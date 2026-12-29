import { randomUUID } from 'node:crypto'
import { chamar, servir } from '../http.mjs'
import { Breaker, espera, esperar } from '../resiliencia.mjs'

export async function criarPagamento({ log, politica, urlFornecedor, broker }) {
  const pagamentos = new Map()
  let ativo = true
  const { prazoMs, conciliacao } = politica.fornecedor
  const breaker = new Breaker({
    ...politica.fornecedor.breaker,
    aoMudar: (estado) => log('pagamento', `breaker do fornecedor: ${estado}`),
  })
  const urlDe = (p) => `${urlFornecedor}/charges/${p.orderId}`

  // O orderId é a chave no fornecedor: repetir nunca gera segunda cobrança.
  const autorizar = (p) =>
    breaker.executar(() => chamar(urlDe(p), {
      metodo: 'PUT', prazoMs, correlationId: p.correlationId,
      corpo: { amountCents: p.amountCents, paymentMethodToken: p.paymentMethodToken },
    }))

  function resolver(p, resposta) {
    if (resposta.status !== 200) throw new Error(`fornecedor respondeu ${resposta.status}`)
    // Um estorno pedido enquanto a resposta estava a caminho prevalece.
    if (!p.estornar) p.status = resposta.corpo.status
  }

  async function conciliar(p) {
    for (let n = 1; ativo && p.status === 'UNKNOWN' && !p.estornar; n++) {
      await esperar(espera(n, conciliacao))
      if (!ativo || p.estornar) return
      try {
        const consulta = await breaker.executar(() => chamar(urlDe(p), { prazoMs, correlationId: p.correlationId }))
        log('pagamento', 'conciliação consultou o fornecedor', p.correlationId, {
          orderId: p.orderId, tentativa: n, encontrou: consulta.status === 200,
        })
        if (p.estornar) return
        resolver(p, consulta.status === 404 ? await autorizar(p) : consulta)
      } catch (erro) {
        log('pagamento', 'conciliação sem resultado', p.correlationId, { orderId: p.orderId, tentativa: n, motivo: erro.message })
      }
    }
    if (p.status === 'UNKNOWN' || p.estornar) return
    log('pagamento', 'resultado conciliado', p.correlationId, { orderId: p.orderId, status: p.status })
    broker.publicar({
      eventId: randomUUID(),
      eventType: p.status === 'AUTHORIZED' ? 'PaymentAuthorized' : 'PaymentDeclined',
      occurredAt: new Date().toISOString(),
      orderId: p.orderId, correlationId: p.correlationId,
    })
  }

  async function estornar(p) {
    for (let n = 1; ativo; n++) {
      try {
        const r = await breaker.executar(() => chamar(`${urlDe(p)}/refund`, { metodo: 'POST', prazoMs, correlationId: p.correlationId }))
        if (r.status === 200) {
          p.status = r.corpo.status
          log('pagamento', 'estorno concluído', p.correlationId, { orderId: p.orderId, status: p.status })
          return
        }
      } catch (erro) {
        log('pagamento', 'estorno sem resposta, será repetido', p.correlationId, { orderId: p.orderId, tentativa: n, motivo: erro.message })
      }
      await esperar(espera(n, conciliacao))
    }
  }

  const servidor = await servir(async ({ metodo, caminho, texto, correlationId }) => {
    const [, orderId, estorno] = caminho.match(/^\/payments\/([^/]+)(\/refund)?$/) ?? []
    if (!orderId) return { status: 404 }
    let p = pagamentos.get(orderId)
    if (metodo === 'POST' && estorno) {
      // Aceita mesmo sem conhecer o pagamento: a chave é anulada no fornecedor.
      if (!p) pagamentos.set(orderId, p = { orderId, correlationId, status: 'UNKNOWN' })
      if (!p.estornar && p.status !== 'DECLINED') {
        p.estornar = true
        void estornar(p)
      }
      return { status: 202, corpo: { status: p.status } }
    }
    if (metodo !== 'PUT') return { status: 404 }
    if (!p) {
      p = { orderId, correlationId, status: 'UNKNOWN', ...JSON.parse(texto) }
      pagamentos.set(orderId, p)
      try {
        resolver(p, await autorizar(p))
      } catch (erro) {
        log('pagamento', 'resultado desconhecido', correlationId, { orderId, motivo: erro.message })
        void conciliar(p)
      }
    }
    return { status: p.status === 'UNKNOWN' ? 202 : 200, corpo: { status: p.status } }
  })
  return { ...servidor, pagamentos, fechar() { ativo = false; servidor.fechar() } }
}
