import { criarAmbiente } from '../src/ambiente.mjs'
import { esperar } from '../src/resiliencia.mjs'

export function criarRegistro(inicio) {
  const linha = (texto) =>
    console.log(`${new Date().toISOString()} +${String(Date.now() - inicio).padStart(5)}ms ${texto}`)
  const log = (servico, mensagem, correlationId = '-', dados = {}) =>
    linha(`[${servico}] ${mensagem} cid=${correlationId}${Object.entries(dados).map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).join('')}`)
  return { linha, log }
}

export async function cenario(titulo, executar, opcoes = {}) {
  const inicio = Date.now()
  let falhas = 0
  const { linha, log } = criarRegistro(inicio)

  console.log(`# ${titulo}\n# Node.js ${process.version}`)
  const amb = await criarAmbiente({ log, ...opcoes })
  const ajuda = {
    amb, esperar, inicio,
    passo: (texto) => linha(`---- ${texto}`),
    medir: (nome, valor) => linha(`MEDIDA ${nome}: ${valor}`),
    conferir(descricao, ok) {
      if (!ok) falhas++
      linha(`${ok ? 'OK    ' : 'FALHOU'} ${descricao}`)
    },
    async ate(condicao, limiteMs = 10_000) {
      const fim = Date.now() + limiteMs
      while (!(await condicao())) {
        if (Date.now() > fim) return false
        await esperar(20)
      }
      return true
    },
  }
  try {
    await executar(ajuda)
  } catch (erro) {
    falhas++
    console.error(erro)
  }
  amb.fechar()
  linha(falhas ? `RESULTADO: ${falhas} verificação(ões) falharam` : 'RESULTADO: todas as verificações passaram')
  process.exit(falhas ? 1 : 0)
}
