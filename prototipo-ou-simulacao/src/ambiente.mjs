import { randomBytes, randomUUID } from 'node:crypto'
import { politicaAcelerada } from './politica.mjs'
import { chamar } from './http.mjs'
import { criarBroker } from './broker.mjs'
import { criarEstoque } from './servicos/estoque.mjs'
import { criarFornecedor } from './servicos/fornecedor.mjs'
import { criarPagamento } from './servicos/pagamento.mjs'
import { criarPedido } from './servicos/pedido.mjs'
import { criarNotificacao } from './servicos/notificacao.mjs'
import { criarParceiros } from './servicos/parceiros.mjs'
import { criarErp } from './servicos/erp.mjs'

export function precosDeExemplo(agora = Date.now()) {
  const min = 60_000
  return {
    'SKU-9': [
      { version: 16, amountCents: 4590, valeuAte: agora - 60 * min },
      { version: 17, amountCents: 4990, valeuAte: agora - 5 * min },
      { version: 18, amountCents: 5290 },
    ],
  }
}

// Sobe todos os serviços em portas locais livres. Cada um só expõe seus dados por
// HTTP ou evento; as referências devolvidas servem para injetar falhas e conferir.
export async function criarAmbiente({ log = () => {}, politica = politicaAcelerada, saldo = { 'SKU-9': 1000 }, comPedido = true } = {}) {
  const segredo = randomBytes(32).toString('hex')
  const broker = criarBroker({ politica: politica.consumidor, log })
  const estoque = await criarEstoque({ log, saldo, validadeMs: politica.reserva.validadeMs })
  const fornecedor = await criarFornecedor({ log })
  const pagamento = await criarPagamento({ log, politica, urlFornecedor: fornecedor.url, broker })
  // O cenário 5 sobe Pedido em outro processo, para poder derrubá-lo.
  const pedido = comPedido && await criarPedido({
    log, politica, precos: precosDeExemplo(), urlEstoque: estoque.url, urlPagamento: pagamento.url, broker,
  })
  const notificacao = criarNotificacao({ log, broker })
  const erp = await criarErp({ log, segredo })
  const parceiros = criarParceiros({ log, politica, broker, urlErp: erp.url, segredo })

  const autorizacao = (cliente) => ({ authorization: `Bearer demo-${cliente}` })
  const amb = {
    broker, estoque, fornecedor, pagamento, pedido, notificacao, erp, parceiros,
    async comprar({ chave = randomUUID(), correlationId = randomUUID(), cliente = 'C-17', quantidade = 2, preco = { amountCents: 5290, version: 18 }, sku = 'SKU-9', token = 'pmt_exemplo' } = {}) {
      const inicio = performance.now()
      const r = await chamar(`${amb.pedido.url}/v1/orders`, {
        metodo: 'POST', correlationId, cabecalhos: { ...autorizacao(cliente), 'idempotency-key': chave },
        corpo: { items: [{ sku, quantity: quantidade, seenPrice: preco }], currency: 'BRL', paymentMethodToken: token },
      })
      return { ...r, duracaoMs: Math.round(performance.now() - inicio), chave, correlationId }
    },
    consultar: (orderId, cliente = 'C-17') =>
      chamar(`${amb.pedido.url}/v1/orders/${orderId}`, { cabecalhos: autorizacao(cliente) }),
    fechar() {
      for (const s of [broker, parceiros, amb.pedido, pagamento, fornecedor, estoque, erp]) s?.fechar?.()
    },
  }
  return amb
}
