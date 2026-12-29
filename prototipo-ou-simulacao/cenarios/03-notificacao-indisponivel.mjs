import { cenario } from './roteiro.mjs'

await cenario('Cenário 3: Notificação indisponível', async ({ amb, passo, medir, conferir, ate, esperar }) => {
  const { broker, notificacao, parceiros } = amb
  const enviadasDe = (id) => notificacao.enviadas.filter((n) => n.orderId === id).length

  passo('ANTES: Notificação saudável')
  const antes = await amb.comprar()
  conferir('mensagem enviada', await ate(() => enviadasDe(antes.corpo.orderId) === 1))

  passo('FALHA: Notificação fora do ar')
  notificacao.falha.indisponivel = true
  const compra = await amb.comprar()
  const id = compra.corpo.orderId
  medir('resposta', `${compra.status} ${compra.corpo.status} em ${compra.duracaoMs} ms`)
  conferir('checkout confirma mesmo assim', compra.corpo.status === 'CONFIRMED' && compra.duracaoMs <= 800)
  conferir('Parceiros recebe o evento normalmente', await ate(() => parceiros.entregues.some((w) => w.orderId === id)))
  await esperar(700)
  medir('eventos aguardando Notificação', broker.pendentes('notificacao'))
  conferir('evento preservado e mensagem ainda não enviada', broker.pendentes('notificacao') === 1 && enviadasDe(id) === 0)

  passo('DEPOIS: Notificação volta')
  notificacao.falha.indisponivel = false
  conferir('mensagem enviada com atraso', await ate(() => enviadasDe(id) === 1))

  passo('O broker entrega o mesmo evento outra vez')
  broker.publicar(broker.eventos.find((e) => e.orderId === id && e.eventType === 'OrderConfirmed'))
  await ate(() => broker.pendentes('notificacao') === 0)
  medir('mensagens enviadas para o pedido', enviadasDe(id))
  conferir('repetição descartada: uma só mensagem', enviadasDe(id) === 1)
  conferir('estado do pedido não mudou', (await amb.consultar(id)).corpo.status === 'CONFIRMED')
})
