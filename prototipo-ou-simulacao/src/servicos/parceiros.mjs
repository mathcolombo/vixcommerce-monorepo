import { createHmac } from 'node:crypto'
import { chamar } from '../http.mjs'
import { espera, esperar } from '../resiliencia.mjs'

export const assinar = (segredo, momento, corpo) =>
  createHmac('sha256', segredo).update(`${momento}.${corpo}`).digest('hex')

// Uma fila por parceiro, com um envio por vez: quando ele pede pausa, a fila inteira espera.
export function criarParceiros({ log, politica, broker, urlErp, segredo }) {
  const { prazoMs, tentativas } = politica.webhook
  const fila = []
  const vistos = new Set()
  const entregues = []
  const manuais = []
  const metricas = { envios: 0, respostas429: 0 }
  let ocupado = false
  let ativo = true

  async function enviar(w) {
    for (let n = 1; ativo && n <= tentativas; n++) {
      metricas.envios++
      let pausa = espera(n, politica.webhook)
      let motivo
      try {
        const momento = String(Math.floor(Date.now() / 1000))
        const r = await chamar(urlErp, {
          metodo: 'POST', corpo: w.corpo, prazoMs, correlationId: w.correlationId,
          cabecalhos: { 'x-timestamp': momento, 'x-event-id': w.eventId, 'x-signature': assinar(segredo, momento, w.corpo) },
        })
        if (r.status < 300) {
          entregues.push({ ...w, tentativas: n })
          log('parceiros', 'webhook entregue', w.correlationId, { orderId: w.orderId, tentativa: n })
          return
        }
        motivo = `status ${r.status}`
        if (r.status === 429) {
          metricas.respostas429++
          const segundos = Number(r.cabecalhos.get('retry-after'))
          // Jitter somado: nunca voltar antes do que o parceiro pediu.
          if (segundos > 0) pausa = segundos * 1000 + Math.random() * 100
        } else if (r.status < 500) {
          log('parceiros', 'erro definitivo', w.correlationId, { orderId: w.orderId, motivo })
          break
        }
      } catch (erro) {
        motivo = erro.message
      }
      const ultima = n === tentativas
      log('parceiros', ultima ? 'última tentativa falhou' : 'webhook reagendado', w.correlationId, {
        orderId: w.orderId, tentativa: n, motivo, ...(!ultima && { esperaMs: Math.round(pausa) }),
      })
      if (!ultima) await esperar(pausa)
    }
    if (!ativo) return
    manuais.push(w)
    log('parceiros', 'enviado para tratamento manual', w.correlationId, { orderId: w.orderId })
  }

  async function esvaziar() {
    if (ocupado) return
    ocupado = true
    while (ativo && fila.length) await enviar(fila.shift())
    ocupado = false
  }

  broker.assinar('parceiros', ['OrderConfirmed'], (evento) => {
    if (vistos.has(evento.eventId)) return
    vistos.add(evento.eventId)
    // Formato externo próprio: o evento interno não é exposto diretamente.
    const corpo = JSON.stringify({
      id: evento.eventId, tipo: 'pedido.confirmado', pedido: evento.orderId,
      itens: evento.data.items.map((i) => ({ codigo: i.sku, quantidade: i.quantity })),
      totalCentavos: evento.data.totalCents,
    })
    fila.push({ eventId: evento.eventId, orderId: evento.orderId, correlationId: evento.correlationId, corpo })
    void esvaziar()
  })
  return { entregues, manuais, metricas, fechar() { ativo = false } }
}
