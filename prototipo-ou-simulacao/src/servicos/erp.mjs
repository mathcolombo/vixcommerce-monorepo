import { timingSafeEqual } from 'node:crypto'
import { servir } from '../http.mjs'
import { assinar } from './parceiros.mjs'

// ERP de outra empresa: confere a assinatura, limita por janela e deduplica.
export async function criarErp({ log, segredo }) {
  const recebidos = new Set()
  const falha = { quotaPorJanela: Infinity, janelaMs: 1000 }
  const chegadas = []
  let inicioJanela = 0
  let usados = 0

  const servidor = await servir(({ cabecalhos, texto, correlationId }) => {
    const agora = Date.now()
    chegadas.push(agora)
    const momento = cabecalhos['x-timestamp'] ?? ''
    const recebida = Buffer.from(cabecalhos['x-signature'] ?? '')
    const esperada = Buffer.from(assinar(segredo, momento, texto))
    const recente = Math.abs(agora / 1000 - Number(momento)) < 300
    if (!recente || recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return { status: 401 }
    if (agora - inicioJanela >= falha.janelaMs) {
      inicioJanela = agora
      usados = 0
    }
    if (usados >= falha.quotaPorJanela) {
      log('erp', 'respondeu 429', correlationId, { retryAfter: 1 })
      return { status: 429, cabecalhos: { 'retry-after': '1' } }
    }
    usados++
    recebidos.add(cabecalhos['x-event-id'])
    return { status: 200 }
  })
  return { ...servidor, recebidos, falha, chegadas }
}
