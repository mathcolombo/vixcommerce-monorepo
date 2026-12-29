import { cenario } from './roteiro.mjs'
import { politica } from '../src/politica.mjs'

await cenario('Cenário 2: Estoque com 503 transitório e com lentidão', async ({ amb, passo, medir, conferir, esperar, ate }) => {
  const { estoque, fornecedor } = amb

  passo('ANTES: Estoque saudável')
  const antes = await amb.comprar()
  medir('resposta', `${antes.corpo.status} em ${antes.duracaoMs} ms, ${estoque.metricas.tentativasDeReserva} tentativa(s) de reserva`)
  conferir('compra confirmada', antes.corpo.status === 'CONFIRMED')

  passo('FALHA A: um único 503')
  let base = estoque.metricas.tentativasDeReserva
  estoque.falha.proximas503 = 1
  const curta = await amb.comprar()
  medir('resposta', `${curta.corpo.status} em ${curta.duracaoMs} ms, ${estoque.metricas.tentativasDeReserva - base} tentativa(s) de reserva`)
  conferir('a nova tentativa resolve', curta.corpo.status === 'CONFIRMED' && estoque.metricas.tentativasDeReserva - base === 2)

  passo('FALHA B: 503 contínuo durante 20 compras seguidas')
  base = estoque.metricas.tentativasDeReserva
  const autorizacoes = fornecedor.metricas.autorizacoes
  estoque.falha.indisponivel = true
  const compras = []
  for (let i = 0; i < 20; i++) compras.push(await amb.comprar())
  const chamadas = estoque.metricas.tentativasDeReserva - base
  medir('tentativas de reserva', `${chamadas} (sem breaker, seriam até ${20 * politica.estoque.tentativas})`)
  medir('maior duração', `${Math.max(...compras.map((c) => c.duracaoMs))} ms`)
  conferir('todas rejeitadas com STOCK_UNAVAILABLE', compras.every((c) => c.corpo.rejectionReason === 'STOCK_UNAVAILABLE'))
  conferir('breaker contém a tempestade em 5 tentativas', chamadas === politica.estoque.breaker.falhas)
  conferir('nenhuma cobrança solicitada', fornecedor.metricas.autorizacoes === autorizacoes)
  conferir('todas respondem dentro de 800 ms', compras.every((c) => c.duracaoMs <= 800))

  passo('DEPOIS: Estoque volta; aguarda a pausa do breaker')
  estoque.falha.indisponivel = false
  await esperar(politica.estoque.breaker.pausaMs)
  const depois = await amb.comprar()
  medir('resposta', `${depois.corpo.status} em ${depois.duracaoMs} ms`)
  conferir('checkout se recupera sozinho', depois.corpo.status === 'CONFIRMED')

  await ate(() => estoque.reservado('SKU-9') === 0)
  passo('FALHA C: Estoque responde só depois de 500 ms')
  estoque.falha.atrasoMs = 500
  const lenta = await amb.comprar()
  medir('resposta', `${lenta.corpo.status} ${lenta.corpo.rejectionReason} em ${lenta.duracaoMs} ms`)
  conferir('rejeitada dentro de 800 ms, sem cobrança', lenta.corpo.rejectionReason === 'STOCK_UNAVAILABLE' && lenta.duracaoMs <= 800
    && !fornecedor.cobrancas.has(lenta.corpo.orderId))
  await esperar(700)
  medir('unidades presas pelo pedido rejeitado', estoque.reservado('SKU-9'))
  conferir('a reserva atrasada não prende o estoque', estoque.reservas.get(lenta.corpo.orderId).situacao === 'liberada'
    && estoque.reservado('SKU-9') === 0)
})
