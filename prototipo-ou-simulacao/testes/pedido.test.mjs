import test from 'node:test'
import assert from 'node:assert/strict'
import { criarAmbiente } from '../src/ambiente.mjs'
import { politicaAcelerada } from '../src/politica.mjs'
import { esperar } from '../src/resiliencia.mjs'

async function com(opcoes, fn) {
  const amb = await criarAmbiente(opcoes)
  try { await fn(amb) } finally { amb.fechar() }
}
const tipo = (r) => r.corpo.type.split('/').at(-1)

test('mesma chave: 409 em execução, 422 com outro conteúdo, 200 na repetição', () => com({}, async (amb) => {
  amb.fornecedor.falha.modo = 'perde-resposta'
  const chave = 'chave-de-teste-0001'
  const primeira = amb.comprar({ chave })
  await esperar(100)
  const durante = await amb.comprar({ chave })
  assert.deepEqual([durante.status, tipo(durante)], [409, 'request-in-progress'])
  assert.equal((await primeira).status, 201)
  const outra = await amb.comprar({ chave, quantidade: 3 })
  assert.deepEqual([outra.status, tipo(outra)], [422, 'idempotency-key-reused'])
  assert.equal((await amb.comprar({ chave })).status, 200)
  assert.equal((await amb.comprar({ chave, cliente: 'C-99' })).status, 201, 'a chave vale por cliente')
}))

test('regras do preço visto', () => com({}, async (amb) => {
  const recente = await amb.comprar({ preco: { amountCents: 4990, version: 17 } })
  assert.equal(recente.status, 201)
  assert.equal(recente.corpo.items[0].unitPriceCents, 4990)
  const antigo = await amb.comprar({ preco: { amountCents: 4590, version: 16 } })
  assert.deepEqual([antigo.status, tipo(antigo)], [409, 'price-changed'])
  assert.equal(antigo.corpo.currentPrices[0].amountCents, 5290)
  const forjado = await amb.comprar({ preco: { amountCents: 1, version: 18 } })
  assert.deepEqual([forjado.status, tipo(forjado)], [422, 'invalid-order'])
  const futuro = await amb.comprar({ preco: { amountCents: 6000, version: 19 } })
  assert.equal(futuro.status, 503)
  assert.ok(futuro.cabecalhos.get('retry-after'))
}))

test('sem saldo não cobra; recusa libera a reserva', () => com({ saldo: { 'SKU-9': 2 } }, async (amb) => {
  const demais = await amb.comprar({ quantidade: 3 })
  assert.equal(demais.corpo.rejectionReason, 'OUT_OF_STOCK')
  assert.equal(amb.fornecedor.metricas.autorizacoes, 0)
  const recusado = await amb.comprar({ token: 'pmt_recusado' })
  assert.equal(recusado.corpo.rejectionReason, 'PAYMENT_DECLINED')
  await esperar(100)
  assert.equal(amb.estoque.reservado('SKU-9'), 0)
  assert.equal((await amb.comprar()).corpo.status, 'CONFIRMED')
}))

test('compras simultâneas nunca reservam além do saldo', () => com({ saldo: { 'SKU-9': 6 } }, async (amb) => {
  const compras = await Promise.all(Array.from({ length: 10 }, () => amb.comprar()))
  assert.equal(compras.filter((c) => c.corpo.status === 'CONFIRMED').length, 3)
}))

test('pedido de outro cliente responde 404', () => com({}, async (amb) => {
  const { corpo } = await amb.comprar()
  assert.equal((await amb.consultar(corpo.orderId, 'C-99')).status, 404)
}))

test('sem vaga para chamar Pagamento, o pedido fica PENDING e é reenviado', () =>
  com({ politica: { ...politicaAcelerada, pagamento: { ...politicaAcelerada.pagamento, simultaneas: 1 } } }, async (amb) => {
    amb.fornecedor.falha.modo = 'perde-resposta'
    const lenta = amb.comprar()
    await esperar(100)
    const semVaga = await amb.comprar()
    assert.equal(semVaga.corpo.status, 'PENDING')
    amb.fornecedor.falha.modo = 'normal'
    await lenta
    const fim = Date.now() + 5000
    while ((await amb.consultar(semVaga.corpo.orderId)).corpo.status !== 'CONFIRMED') {
      assert.ok(Date.now() < fim, 'deveria confirmar')
      await esperar(20)
    }
  }))

test('Estoque instável e pagamento sem resposta juntos cabem em 800 ms', () => com({}, async (amb) => {
  amb.estoque.falha.proximas503 = 2
  amb.fornecedor.falha.modo = 'perde-resposta'
  const compra = await amb.comprar()
  assert.equal(compra.corpo.status, 'PENDING')
  assert.ok(compra.duracaoMs <= 800, `levou ${compra.duracaoMs} ms`)
}))

const ate = async (condicao, limiteMs = 6000) => {
  const fim = Date.now() + limiteMs
  while (!(await condicao())) {
    assert.ok(Date.now() < fim, 'tempo esgotado')
    await esperar(20)
  }
}
const estado = async (amb, id) => (await amb.consultar(id)).corpo

test('compra confirmada dá baixa no saldo uma única vez', () => com({ saldo: { 'SKU-9': 10 } }, async (amb) => {
  await amb.comprar()
  await ate(() => amb.estoque.saldo['SKU-9'] === 8)
  assert.equal(amb.estoque.reservado('SKU-9'), 0)
}))

test('a reserva é renovada enquanto o pagamento é desconhecido', () => com({ saldo: { 'SKU-9': 2 } }, async (amb) => {
  amb.fornecedor.falha.modo = 'perde-requisicao'
  const { corpo } = await amb.comprar()
  // Outro cliente insiste por mais tempo que a validade de 1200 ms da simulação.
  const fim = Date.now() + 1800
  while (Date.now() < fim) {
    assert.equal((await amb.comprar({ cliente: 'C-99' })).corpo.rejectionReason, 'OUT_OF_STOCK')
    await esperar(50)
  }
  amb.fornecedor.falha.modo = 'normal'
  await ate(async () => (await estado(amb, corpo.orderId)).status === 'CONFIRMED')
}))

test('reserva abandonada vence e devolve o estoque', () => com({ saldo: { 'SKU-9': 2 } }, async (amb) => {
  await fetch(`${amb.estoque.url}/reservations/O-1`, { method: 'PUT', body: JSON.stringify({ items: [{ sku: 'SKU-9', quantity: 2 }] }) })
  assert.equal((await amb.comprar()).corpo.rejectionReason, 'OUT_OF_STOCK')
  await esperar(politicaAcelerada.reserva.validadeMs + 50)
  assert.equal((await amb.comprar()).corpo.status, 'CONFIRMED')
}))

test('reserva perdida e sem saldo: rejeita e estorna a cobrança', () => com({ saldo: { 'SKU-9': 2 } }, async (amb) => {
  amb.fornecedor.falha.modo = 'perde-resposta'
  const { corpo } = await amb.comprar()
  assert.equal(corpo.status, 'PENDING')
  // Outro canal vende o que restava antes da renovação.
  amb.estoque.reservas.get(corpo.orderId).venceEm = 0
  amb.estoque.saldo['SKU-9'] = 0
  amb.fornecedor.falha.modo = 'normal'
  await ate(() => amb.fornecedor.cobrancas.get(corpo.orderId).status === 'REFUNDED')
  const final = await estado(amb, corpo.orderId)
  assert.deepEqual([final.status, final.rejectionReason], ['REJECTED', 'OUT_OF_STOCK'])
  assert.ok(!amb.broker.eventos.some((e) => e.eventType === 'OrderConfirmed'))
}))

test('estorno de pagamento que nunca chegou anula a chave', () => com({}, async (amb) => {
  await fetch(`${amb.pagamento.url}/payments/O-1/refund`, { method: 'POST' })
  await ate(() => amb.fornecedor.cobrancas.get('O-1')?.status === 'VOIDED')
  const r = await fetch(`${amb.fornecedor.url}/charges/O-1`, { method: 'PUT', body: JSON.stringify({ amountCents: 1, paymentMethodToken: 'x' }) })
  assert.equal((await r.json()).status, 'VOIDED')
}))

test('Estoque lento não deixa reserva presa', () => com({}, async (amb) => {
  amb.estoque.falha.atrasoMs = 300
  const { corpo } = await amb.comprar()
  assert.equal(corpo.rejectionReason, 'STOCK_UNAVAILABLE')
  await esperar(600)
  assert.equal(amb.estoque.reservado('SKU-9'), 0)
}))

test('pedido rejeitado: a mesma chave repete a rejeição, uma nova chave compra', () => com({}, async (amb) => {
  amb.estoque.falha.indisponivel = true
  const primeira = await amb.comprar()
  assert.equal(primeira.corpo.rejectionReason, 'STOCK_UNAVAILABLE')
  amb.estoque.falha.indisponivel = false
  const repetida = await amb.comprar({ chave: primeira.chave })
  assert.deepEqual([repetida.status, repetida.corpo.orderId, repetida.corpo.status], [200, primeira.corpo.orderId, 'REJECTED'])
  const nova = await amb.comprar()
  assert.deepEqual([nova.status, nova.corpo.status], [201, 'CONFIRMED'])
}))
