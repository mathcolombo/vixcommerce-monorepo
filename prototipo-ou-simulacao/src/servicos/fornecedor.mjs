import { servir } from '../http.mjs'

// Fornecedor de pagamento externo. Deduplica pela chave recebida.
export async function criarFornecedor({ log }) {
  const cobrancas = new Map()
  // modo: normal | perde-resposta (cobra e não responde) | perde-requisicao (não cobra nem responde)
  const falha = { modo: 'normal' }
  const metricas = { autorizacoes: 0, consultas: 0 }

  const servidor = await servir(({ metodo, caminho, texto, correlationId }) => {
    const [, chave, estorno] = caminho.match(/^\/charges\/([^/]+)(\/refund)?$/) ?? []
    if (!chave) return { status: 404 }
    if (metodo === 'GET') {
      metricas.consultas++
      const cobranca = cobrancas.get(chave)
      return cobranca ? { status: 200, corpo: cobranca } : { status: 404 }
    }
    if (!estorno) metricas.autorizacoes++
    if (falha.modo === 'perde-requisicao') {
      log('fornecedor', 'requisição perdida, nada mudou', correlationId, { chave })
      return null
    }
    if (estorno) {
      const cobranca = cobrancas.get(chave)
      if (cobranca?.status === 'AUTHORIZED') {
        cobranca.status = 'REFUNDED'
        log('fornecedor', 'cobrança estornada', correlationId, { chave })
      } else if (!cobranca) {
        // Anula a chave: uma cobrança atrasada não terá efeito.
        cobrancas.set(chave, { status: 'VOIDED', amountCents: 0 })
        log('fornecedor', 'chave anulada sem cobrança', correlationId, { chave })
      }
      return { status: 200, corpo: cobrancas.get(chave) }
    }
    if (!cobrancas.has(chave)) {
      const { amountCents, paymentMethodToken } = JSON.parse(texto)
      const status = paymentMethodToken === 'pmt_recusado' ? 'DECLINED' : 'AUTHORIZED'
      cobrancas.set(chave, { status, amountCents })
      log('fornecedor', status === 'AUTHORIZED' ? 'cobrança autorizada' : 'cobrança recusada', correlationId, { chave, amountCents })
    }
    if (falha.modo === 'perde-resposta') {
      log('fornecedor', 'resposta perdida', correlationId, { chave })
      return null
    }
    return { status: 200, corpo: cobrancas.get(chave) }
  })
  return { ...servidor, cobrancas, falha, metricas }
}
