import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { cenario } from './roteiro.mjs'
import { servir } from '../src/http.mjs'

await cenario('Cenário 5: queda de Pedido', async ({ amb, inicio, passo, medir, conferir, ate, esperar }) => {
  const pasta = mkdtempSync(join(tmpdir(), 'vixcommerce-'))
  const BANCO = join(pasta, 'pedido.db')
  // Os demais serviços seguem no ar; só Pedido cai.
  const entradaBroker = await servir(({ texto }) => {
    amb.broker.publicar(JSON.parse(texto))
    return { status: 202 }
  })
  let processo
  async function subir(QUEDA = '') {
    processo = fork(new URL('./processo-pedido.mjs', import.meta.url), {
      env: {
        ...process.env, INICIO: inicio, BANCO, QUEDA,
        URL_ESTOQUE: amb.estoque.url, URL_PAGAMENTO: amb.pagamento.url, URL_BROKER: entradaBroker.url,
      },
    })
    const [{ url }] = await once(processo, 'message')
    amb.pedido = { url }
  }
  async function parar() {
    const fim = once(processo, 'exit')
    processo.disconnect()
    await fim
  }
  const recebidos = (id) => amb.broker.eventos.filter((e) => e.eventType === 'OrderConfirmed' && e.orderId === id)
  const enviadas = (id) => amb.notificacao.enviadas.filter((n) => n.orderId === id).length
  const noBanco = () => {
    const db = new DatabaseSync(BANCO, { readOnly: true })
    const { numero, status } = db.prepare('SELECT numero, status FROM pedidos ORDER BY numero DESC LIMIT 1').get()
    const eventos = db.prepare('SELECT evento, publicado_em FROM outbox').all()
      .map((l) => ({ ...JSON.parse(l.evento), publicado: l.publicado_em !== null })).filter((e) => e.orderId === `O-${numero}`)
    db.close()
    return { id: `O-${numero}`, status, eventos }
  }

  try {
    passo('ANTES: Pedido saudável')
    await subir()
    const antes = await amb.comprar()
    medir('resposta', `${antes.status} ${antes.corpo.status} em ${antes.duracaoMs} ms`)
    conferir('evento publicado uma vez', await ate(() => enviadas(antes.corpo.orderId) === 1) && recebidos(antes.corpo.orderId).length === 1)
    await parar()

    for (const [ponto, titulo, statusNaQueda, publicacoes] of [
      ['evento-gravado', 'QUEDA A: depois de gravar o pedido e o evento, antes de publicar', 'CONFIRMED', 1],
      ['evento-publicado', 'QUEDA B: depois de publicar, antes de marcar como publicado', 'CONFIRMED', 2],
      ['pagamento-respondido', 'QUEDA C: depois da cobrança, antes de gravar o resultado', 'PENDING', 1],
    ]) {
      passo(titulo)
      await subir(ponto)
      const chave = crypto.randomUUID()
      const correlationId = crypto.randomUUID()
      const fim = once(processo, 'exit', { signal: AbortSignal.timeout(10_000) })
      const compra = await amb.comprar({ chave, correlationId }).catch((erro) => erro.message)
      const [codigo, sinal] = await fim
      // No Windows, quem se mata com SIGKILL sai com código 1 e sem nome de sinal.
      const morto = sinal === 'SIGKILL' || (process.platform === 'win32' && codigo === 1)
      const queda = Date.now()
      const { id, status, eventos } = noBanco()
      passo(`Processo encerrado por ${sinal ?? `código ${codigo}`}; cid=${correlationId} pedido=${id}`)
      medir('cliente recebeu', typeof compra === 'string' ? `nada (${compra})` : `${compra.status} ${compra.corpo.status}`)
      medir('no banco', `${status}, ${eventos.length} evento(s) no outbox, ${eventos.filter((e) => e.publicado).length} marcado(s)`)
      conferir(`pedido está ${statusNaQueda} e nada consta como publicado`, morto && status === statusNaQueda && eventos.every((e) => !e.publicado))
      conferir(`broker recebeu ${publicacoes - 1} evento(s) até aqui`, recebidos(id).length === publicacoes - 1)

      passo('Pedido volta, com o mesmo banco')
      await subir()
      conferir('evento é publicado e a mensagem sai', await ate(() => recebidos(id).length === publicacoes && enviadas(id) === 1))
      medir('da queda até o evento', `${Date.now() - queda} ms`)
      const repeticao = await amb.comprar({ chave, correlationId })
      conferir('cliente repete a chave e recebe o mesmo pedido', repeticao.status === 200 && repeticao.corpo.orderId === id && repeticao.corpo.status === 'CONFIRMED')
      await esperar(500)
      medir('publicações do evento', recebidos(id).length)
      conferir(`publicado ${publicacoes} vez(es), sempre com o mesmo eventId`, recebidos(id).length === publicacoes && new Set(recebidos(id).map((e) => e.eventId)).size === 1)
      conferir('uma mensagem e uma cobrança', enviadas(id) === 1 && amb.fornecedor.cobrancas.get(id)?.status === 'AUTHORIZED')
      conferir('outbox sem pendências', noBanco().eventos.every((e) => e.publicado))
      await parar()
    }
    medir('pedidos e cobranças', `${amb.estoque.reservas.size} e ${amb.fornecedor.cobrancas.size}`)
    conferir('quatro compras, quatro cobranças', amb.fornecedor.cobrancas.size === 4)
  } finally {
    if (processo?.connected) processo.kill('SIGKILL')
    entradaBroker.fechar()
    rmSync(pasta, { recursive: true, force: true })
  }
}, { comPedido: false })
