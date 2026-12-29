// Sobe a simulação e confere respostas e eventos reais contra os contratos.
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { parse } from 'yaml'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { criarAmbiente } from '../prototipo-ou-simulacao/src/ambiente.mjs'

const ler = (nome) => parse(readFileSync(new URL(nome, import.meta.url), 'utf8'))
const openapi = ler('./openapi.yaml')
const asyncapi = ler('./asyncapi.yaml')
const ajv = new Ajv({ allErrors: true, strict: false })
addFormats(ajv)

const seguir = (no) => (no.$ref ? no.$ref.slice(2).split('/').reduce((o, k) => o[k], openapi) : no)
const operacoes = { createOrder: openapi.paths['/orders'].post, getOrder: openapi.paths['/orders/{orderId}'].get }
const vistos = new Set()
let falhas = 0

function relatar(nome, erros) {
  if (erros.length) falhas++
  console.log(`${erros.length ? 'FALHA' : 'OK   '} ${nome}${erros.length ? `: ${erros.join('; ')}` : ''}`)
}

function validar(schema, valor) {
  const conferir = ajv.compile({ ...schema, components: openapi.components })
  return conferir(valor) ? [] : [ajv.errorsText(conferir.errors)]
}

async function conferir(nome, operationId, esperado, caminho, { metodo = 'GET', cabecalhos = {}, corpo } = {}) {
  const r = await fetch(`${amb.pedido.url}${caminho}`, {
    method: metodo,
    headers: { authorization: 'Bearer demo-C-17', 'content-type': 'application/json', ...cabecalhos },
    body: typeof corpo === 'string' || corpo === undefined ? corpo : JSON.stringify(corpo),
  })
  const recebido = await r.json()
  const erros = []
  if (r.status !== esperado) erros.push(`esperava ${esperado}, recebeu ${r.status}`)
  const documentada = operacoes[operationId].responses[r.status]
  if (!documentada) erros.push(`status ${r.status} fora do contrato`)
  else {
    vistos.add(`${operationId} ${r.status}`)
    const resposta = seguir(documentada)
    const tipo = r.headers.get('content-type')
    const conteudo = resposta.content[tipo]
    for (const h of Object.keys(resposta.headers ?? {})) if (!r.headers.has(h)) erros.push(`sem cabeçalho ${h}`)
    if (!conteudo) erros.push(`tipo ${tipo} fora do contrato`)
    else {
      erros.push(...validar(conteudo.schema, recebido))
      const conhecidos = Object.keys(seguir(conteudo.schema).properties)
      const extras = Object.keys(recebido).filter((k) => !conhecidos.includes(k))
      if (extras.length) erros.push(`campos não documentados: ${extras}`)
    }
  }
  relatar(`${operationId} ${esperado} ${nome}`, erros)
  return recebido
}

const amb = await criarAmbiente()
const corpo = (mudancas = {}) => ({
  items: [{ sku: 'SKU-9', quantity: 2, seenPrice: { amountCents: 5290, version: 18 } }],
  currency: 'BRL', paymentMethodToken: 'pmt_exemplo', ...mudancas,
})
const comPreco = (amountCents, version) => corpo({ items: [{ sku: 'SKU-9', quantity: 2, seenPrice: { amountCents, version } }] })
const criar = (nome, status, c = corpo(), chave = randomUUID(), cabecalhos = {}) =>
  conferir(nome, 'createOrder', status, '/v1/orders', {
    metodo: 'POST', corpo: c, cabecalhos: { ...(chave && { 'idempotency-key': chave }), ...cabecalhos },
  })

relatar('requisição usada nos testes', validar({ $ref: '#/components/schemas/CreateOrderRequest' }, corpo()))

const chave = randomUUID()
const pedido = await criar('confirmado', 201, corpo(), chave)
await criar('repetição', 200, corpo(), chave)
await criar('chave com outro conteúdo', 422, comPreco(4990, 17), chave)
await criar('pagamento recusado', 201, corpo({ paymentMethodToken: 'pmt_recusado' }))
amb.estoque.falha.indisponivel = true
const semEstoque = randomUUID()
const rejeitado = await criar('Estoque indisponível', 201, corpo(), semEstoque)
amb.estoque.falha.indisponivel = false
const repetido = await criar('rejeição repetida com a mesma chave', 200, corpo(), semEstoque)
relatar('REJECTED é definitivo para a mesma chave', repetido.status === 'REJECTED' && repetido.orderId === rejeitado.orderId ? [] : ['mudou de resultado'])
await criar('sem chave', 400, corpo(), null)
await criar('JSON malformado', 400, '{')
await criar('sem token', 401, corpo(), randomUUID(), { authorization: '' })
await criar('preço vencido', 409, comPreco(4590, 16))
await criar('preço forjado', 422, comPreco(1, 18))
await criar('preço não sincronizado', 503, comPreco(6000, 19))
await conferir('encontrado', 'getOrder', 200, `/v1/orders/${pedido.orderId}`)
await conferir('inexistente', 'getOrder', 404, '/v1/orders/O-1')
await conferir('sem token', 'getOrder', 401, `/v1/orders/${pedido.orderId}`, { cabecalhos: { authorization: '' } })

amb.fornecedor.falha.modo = 'perde-resposta'
const lenta = randomUUID()
const pendente = criar('pendente', 201, corpo(), lenta)
await new Promise((ok) => setTimeout(ok, 100))
await criar('mesma chave em execução', 409, corpo(), lenta)
if ((await pendente).status !== 'PENDING') relatar('estado pendente', ['esperava PENDING'])

const eventoValido = ajv.compile(asyncapi.components.schemas.OrderConfirmedPayload)
const eventos = amb.broker.eventos.filter((e) => e.eventType === 'OrderConfirmed')
relatar(`evento OrderConfirmed (${eventos.length})`, eventos.length === 0 ? ['nenhum evento publicado']
  : eventos.filter((e) => !eventoValido(e)).map(() => ajv.errorsText(eventoValido.errors)))
amb.fechar()

const previstas = Object.entries(operacoes).flatMap(([op, o]) => Object.keys(o.responses).map((s) => `${op} ${s}`))
console.log(`Respostas do contrato não exercitadas: ${previstas.filter((p) => !vistos.has(p)).join(', ')}`)
process.exit(falhas ? 1 : 0)
