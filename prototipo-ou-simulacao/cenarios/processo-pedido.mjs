// Pedido em um processo próprio. Com QUEDA definida, ele se mata com SIGKILL naquele ponto:
// sem encerramento limpo, como em uma queda real.
import { criarPedido } from '../src/servicos/pedido.mjs'
import { politicaAcelerada } from '../src/politica.mjs'
import { precosDeExemplo } from '../src/ambiente.mjs'
import { chamar } from '../src/http.mjs'
import { criarRegistro } from './roteiro.mjs'

const { INICIO, BANCO, URL_ESTOQUE, URL_PAGAMENTO, URL_BROKER, QUEDA } = process.env
const { log } = criarRegistro(Number(INICIO))

const pedido = await criarPedido({
  log, politica: politicaAcelerada, precos: precosDeExemplo(), arquivoBanco: BANCO,
  urlEstoque: URL_ESTOQUE, urlPagamento: URL_PAGAMENTO,
  broker: {
    async publicar(evento) {
      const r = await chamar(URL_BROKER, { metodo: 'POST', corpo: evento, prazoMs: 1000 })
      if (r.status !== 202) throw new Error(`broker respondeu ${r.status}`)
    },
  },
  aoPassar(ponto) {
    if (ponto === QUEDA) process.kill(process.pid, 'SIGKILL')
  },
})
process.on('disconnect', () => process.exit())
process.send({ url: pedido.url })
