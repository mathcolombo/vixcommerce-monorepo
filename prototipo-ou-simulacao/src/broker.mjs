import { espera, esperar } from './resiliencia.mjs'

// Broker simulado: guarda os eventos em ordem e cada consumidor tem sua posição.
// A posição só avança após o consumidor terminar, o que dá entrega "ao menos uma vez".
export function criarBroker({ politica, log }) {
  const eventos = []
  const consumidores = []
  let ativo = true

  async function entregar(c) {
    if (c.ocupado) return
    c.ocupado = true
    let falhas = 0
    while (ativo && c.posicao < eventos.length) {
      const evento = eventos[c.posicao]
      try {
        await c.tratar(evento)
        c.posicao++
        falhas = 0
      } catch (erro) {
        falhas++
        log('broker', 'entrega falhou, evento preservado', evento.correlationId, {
          consumidor: c.nome, eventId: evento.eventId, tentativa: falhas, motivo: erro.message,
        })
        await esperar(espera(falhas, politica))
      }
    }
    c.ocupado = false
  }

  return {
    eventos,
    publicar(evento) {
      eventos.push(structuredClone(evento))
      for (const c of consumidores) void entregar(c)
    },
    assinar(nome, tipos, tratar) {
      consumidores.push({ nome, posicao: 0, tratar: async (e) => { if (tipos.includes(e.eventType)) await tratar(e) } })
    },
    pendentes: (nome) => eventos.length - consumidores.find((c) => c.nome === nome).posicao,
    fechar() { ativo = false },
  }
}
