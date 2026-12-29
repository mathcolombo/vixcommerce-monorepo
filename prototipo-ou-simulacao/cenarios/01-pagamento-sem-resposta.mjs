import { cenario } from './roteiro.mjs'

await cenario('Cenário 1: Pagamento sem resposta após possível autorização', async ({ amb, passo, medir, conferir, ate }) => {
  const cobrancasDe = (id) => [...amb.fornecedor.cobrancas].filter(([chave, c]) => chave === id && c.status === 'AUTHORIZED').length
  const eventosDe = (id) => amb.broker.eventos.filter((e) => e.eventType === 'OrderConfirmed' && e.orderId === id).length
  const confirmado = (id) => ate(async () => (await amb.consultar(id)).corpo.status === 'CONFIRMED')

  passo('ANTES: fornecedor saudável')
  const antes = await amb.comprar()
  medir('resposta', `${antes.status} ${antes.corpo.status} em ${antes.duracaoMs} ms`)
  conferir('compra confirmada', antes.status === 201 && antes.corpo.status === 'CONFIRMED')

  for (const [modo, texto] of [
    ['perde-resposta', 'FALHA A: fornecedor cobra, mas a resposta se perde'],
    ['perde-requisicao', 'FALHA B: a requisição se perde antes da cobrança'],
  ]) {
    passo(texto)
    amb.fornecedor.falha.modo = modo
    const compra = await amb.comprar()
    const id = compra.corpo.orderId
    medir('resposta', `${compra.status} ${compra.corpo.status} em ${compra.duracaoMs} ms`)
    conferir('responde PENDING, sem fabricar sucesso', compra.status === 201 && compra.corpo.status === 'PENDING')
    conferir('responde dentro de 800 ms', compra.duracaoMs <= 800)

    passo('Cliente repete com a mesma chave')
    const repeticao = await amb.comprar({ chave: compra.chave, correlationId: compra.correlationId })
    conferir('devolve 200 e o mesmo pedido', repeticao.status === 200 && repeticao.corpo.orderId === id)

    passo('Fornecedor volta ao normal')
    amb.fornecedor.falha.modo = 'normal'
    conferir('pedido termina CONFIRMED após a conciliação', await confirmado(id))
    const final = (await amb.consultar(id)).corpo
    medir('tempo até o estado final', `${new Date(final.updatedAt) - new Date(final.createdAt)} ms (esperas aceleradas)`)
    conferir('exatamente uma cobrança', cobrancasDe(id) === 1)
    conferir('exatamente um OrderConfirmed', eventosDe(id) === 1)
  }
  medir('pedidos criados', amb.pedido.banco.total())
  medir('chamadas de autorização ao fornecedor', amb.fornecedor.metricas.autorizacoes)
  medir('cobranças efetivas', amb.fornecedor.cobrancas.size)
  conferir('três intenções geraram três pedidos', amb.pedido.banco.total() === 3)
})
