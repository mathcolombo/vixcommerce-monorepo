export function criarNotificacao({ log, broker }) {
  const processados = new Set()
  const enviadas = []
  const falha = { indisponivel: false }
  broker.assinar('notificacao', ['OrderConfirmed'], (evento) => {
    if (falha.indisponivel) throw new Error('Notificação indisponível')
    if (processados.has(evento.eventId)) {
      log('notificacao', 'evento repetido descartado', evento.correlationId, { eventId: evento.eventId })
      return
    }
    enviadas.push({ orderId: evento.orderId, eventId: evento.eventId })
    processados.add(evento.eventId)
    log('notificacao', 'mensagem enviada', evento.correlationId, { orderId: evento.orderId, eventId: evento.eventId })
  })
  return { enviadas, falha }
}
