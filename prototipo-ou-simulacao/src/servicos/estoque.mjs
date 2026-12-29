import { servir } from '../http.mjs'
import { esperar } from '../resiliencia.mjs'

// Uma reserva passa por: ativa -> baixada (vendida) ou liberada.
// Uma reserva ativa que vence deixa de contar, sem precisar de limpeza.
export async function criarEstoque({ log, saldo: inicial, validadeMs }) {
  const saldo = { ...inicial }
  const reservas = new Map()
  const falha = { proximas503: 0, indisponivel: false, atrasoMs: 0 }
  const metricas = { tentativasDeReserva: 0 }

  const valida = (r) => r?.situacao === 'ativa' && r.venceEm > Date.now()
  const reservado = (sku) =>
    [...reservas.values()].filter(valida).flatMap((r) => r.items).filter((i) => i.sku === sku)
      .reduce((s, i) => s + i.quantity, 0)

  function reservar(orderId, texto, correlationId) {
    const r = reservas.get(orderId)
    // Uma reserva que chega depois da liberação não tem efeito.
    if (r?.situacao === 'liberada') {
      log('estoque', 'reserva atrasada ignorada, pedido já liberado', correlationId, { orderId })
      return { status: 410 }
    }
    if (r?.situacao === 'baixada') return { status: 200, corpo: { orderId } }
    const venceEm = Date.now() + validadeMs
    if (valida(r)) {
      r.venceEm = venceEm
      return { status: 200, corpo: { orderId } }
    }
    const { items } = JSON.parse(texto)
    if (items.some((i) => (saldo[i.sku] ?? 0) - reservado(i.sku) < i.quantity)) {
      log('estoque', 'saldo insuficiente', correlationId, { orderId })
      return { status: 409 }
    }
    reservas.set(orderId, { situacao: 'ativa', items, venceEm })
    log('estoque', 'reserva feita', correlationId, { orderId })
    return { status: 201, corpo: { orderId } }
  }

  function liberar(orderId, correlationId) {
    const r = reservas.get(orderId)
    if (r?.situacao === 'baixada') return { status: 409 }
    if (r?.situacao !== 'liberada') {
      // Registra a liberação mesmo sem reserva: a chamada original pode estar a caminho.
      reservas.set(orderId, { situacao: 'liberada', items: [] })
      log('estoque', 'reserva liberada', correlationId, { orderId })
    }
    return { status: 204 }
  }

  function baixar(orderId, correlationId) {
    const r = reservas.get(orderId)
    if (r?.situacao === 'baixada') return { status: 200, corpo: { orderId } }
    if (r?.situacao === 'liberada') return { status: 410 }
    if (!valida(r)) return { status: 404 }
    for (const i of r.items) saldo[i.sku] -= i.quantity
    r.situacao = 'baixada'
    log('estoque', 'reserva baixada do saldo', correlationId, { orderId })
    return { status: 200, corpo: { orderId } }
  }

  const servidor = await servir(async ({ metodo, caminho, texto, correlationId }) => {
    const [, orderId, acao] = caminho.match(/^\/reservations\/([^/]+)(\/commit)?$/) ?? []
    if (!orderId) return { status: 404 }
    const tentativa = metodo === 'PUT'
    if (tentativa) metricas.tentativasDeReserva++
    if (falha.indisponivel || (tentativa && falha.proximas503 > 0)) {
      if (!falha.indisponivel) falha.proximas503--
      log('estoque', 'respondeu 503', correlationId, { orderId })
      return { status: 503 }
    }
    if (tentativa && falha.atrasoMs) await esperar(falha.atrasoMs)
    if (tentativa) return reservar(orderId, texto, correlationId)
    if (metodo === 'DELETE') return liberar(orderId, correlationId)
    if (metodo === 'POST' && acao) return baixar(orderId, correlationId)
    return { status: 404 }
  })
  return { ...servidor, saldo, reservas, reservado, falha, metricas }
}
