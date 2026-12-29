export const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms))

// Espera crescente com jitter total: um valor aleatório entre 0 e o teto.
export const backoff = (n, baseMs, maximoMs = Infinity) =>
  Math.random() * Math.min(maximoMs, baseMs * 2 ** (n - 1))

// Espera entre tentativas em segundo plano: metade do valor inicial é fixa, o resto é jitter.
export const espera = (n, { inicialMs, maximoMs }) => inicialMs / 2 + backoff(n, inicialMs / 2, maximoMs - inicialMs / 2)

// A chamada nem saiu daqui: sabemos com certeza que não houve efeito.
export class RecusaLocal extends Error {}

export class Breaker {
  estado = 'fechado'
  #falhasSeguidas = 0
  #reabreEm = 0
  #testando = false

  constructor({ falhas, pausaMs, aoMudar = () => {} }) {
    Object.assign(this, { limite: falhas, pausaMs, aoMudar })
  }

  async executar(chamada) {
    if (this.estado === 'aberto' && Date.now() >= this.#reabreEm) this.#mudar('meio-aberto')
    if (this.estado === 'aberto' || (this.estado === 'meio-aberto' && this.#testando)) {
      throw new RecusaLocal('breaker aberto')
    }
    const teste = this.estado === 'meio-aberto'
    if (teste) this.#testando = true
    try {
      const resposta = await chamada()
      if (resposta.status >= 500) this.#falhou()
      else this.#funcionou()
      return resposta
    } catch (erro) {
      this.#falhou()
      throw erro
    } finally {
      if (teste) this.#testando = false
    }
  }

  #funcionou() {
    this.#falhasSeguidas = 0
    if (this.estado === 'meio-aberto') this.#mudar('fechado')
  }

  #falhou() {
    this.#falhasSeguidas++
    if (this.estado === 'meio-aberto' || (this.estado === 'fechado' && this.#falhasSeguidas >= this.limite)) {
      this.#reabreEm = Date.now() + this.pausaMs
      this.#mudar('aberto')
    }
  }

  #mudar(estado) {
    this.estado = estado
    this.aoMudar(estado)
  }
}

// Limita chamadas simultâneas. Sem fila: esperar consumiria o orçamento.
export class Bulkhead {
  #emUso = 0
  constructor(limite) {
    this.limite = limite
  }
  async executar(chamada) {
    if (this.#emUso >= this.limite) throw new RecusaLocal('limite de chamadas simultâneas')
    this.#emUso++
    try {
      return await chamada()
    } finally {
      this.#emUso--
    }
  }
}

// Repete em 5xx, timeout ou erro de rede, sempre dentro do prazo total.
// Uma RecusaLocal encerra na hora.
export async function comRetry(chamada, { tentativas, prazoTotalMs, prazoTentativaMs, backoffBaseMs, aoFalhar = () => {} }) {
  const limite = Date.now() + prazoTotalMs
  let ultima
  for (let n = 1; n <= tentativas; n++) {
    const restante = limite - Date.now()
    if (restante <= 0) break
    try {
      const resposta = await chamada(Math.min(prazoTentativaMs, restante))
      if (resposta.status < 500) return resposta
      ultima = new Error(`status ${resposta.status}`)
    } catch (erro) {
      if (erro instanceof RecusaLocal) throw erro
      ultima = erro
    }
    aoFalhar(n, ultima)
    const pausa = backoff(n, backoffBaseMs)
    if (n === tentativas || Date.now() + pausa >= limite) break
    await esperar(pausa)
  }
  throw ultima
}
