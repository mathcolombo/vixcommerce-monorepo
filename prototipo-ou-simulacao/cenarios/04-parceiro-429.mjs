import { cenario } from './roteiro.mjs'
import { politica } from '../src/politica.mjs'

await cenario('Cenário 4: 429 do parceiro', async ({ amb, passo, medir, conferir, ate }) => {
  const { erp, parceiros } = amb

  passo('ANTES: parceiro sem limite')
  await amb.comprar()
  conferir('webhook entregue na primeira tentativa', await ate(() => parceiros.entregues[0]?.tentativas === 1))

  passo('FALHA A: parceiro aceita 2 webhooks por segundo; chegam 5 pedidos')
  erp.falha.quotaPorJanela = 2
  const envios = parceiros.metricas.envios
  const compras = await Promise.all(Array.from({ length: 5 }, () => amb.comprar()))
  conferir('os 5 pedidos são confirmados sem esperar o parceiro', compras.every((c) => c.corpo.status === 'CONFIRMED' && c.duracaoMs <= 800))
  conferir('os 5 webhooks acabam entregues', await ate(() => parceiros.entregues.length === 6))
  medir('envios para 5 webhooks', parceiros.metricas.envios - envios)
  medir('respostas 429', parceiros.metricas.respostas429)
  conferir('cada 429 custou só uma nova tentativa', parceiros.metricas.envios - envios === 5 + parceiros.metricas.respostas429)
  conferir('nenhum webhook perdido', erp.recebidos.size === 6)

  passo('FALHA B: parceiro responde 429 sempre')
  erp.falha.quotaPorJanela = 0
  const base = erp.chegadas.length
  const compra = await amb.comprar()
  conferir('vai para tratamento manual', await ate(() => parceiros.manuais.length === 1))
  const chegadas = erp.chegadas.slice(base)
  const intervalos = chegadas.slice(1).map((t, i) => t - chegadas[i])
  medir('tentativas', chegadas.length)
  medir('intervalos entre tentativas', `${intervalos.join(', ')} ms`)
  conferir('para no limite de tentativas', chegadas.length === politica.webhook.tentativas)
  // 5 ms de folga: relógio e temporizador arredondam de forma diferente.
  conferir('nunca volta antes do Retry-After de 1 s', intervalos.every((i) => i >= 995))
  conferir('pedido continua CONFIRMED', (await amb.consultar(compra.corpo.orderId)).corpo.status === 'CONFIRMED')
})
