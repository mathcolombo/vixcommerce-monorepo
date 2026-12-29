import http from 'node:http'
import { once } from 'node:events'

// Resposta não recebida: o efeito no outro lado é desconhecido.
export class SemResposta extends Error {}

export async function chamar(url, { metodo = 'GET', corpo, cabecalhos = {}, prazoMs, correlationId } = {}) {
  let resposta, texto
  try {
    resposta = await fetch(url, {
      method: metodo,
      headers: {
        ...(corpo !== undefined && { 'content-type': 'application/json' }),
        ...(correlationId && { 'x-correlation-id': correlationId }),
        ...cabecalhos,
      },
      body: corpo === undefined ? undefined : typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
      signal: prazoMs === undefined ? undefined : AbortSignal.timeout(Math.max(1, Math.ceil(prazoMs))),
    })
    texto = await resposta.text()
  } catch (erro) {
    throw new SemResposta(erro.name === 'TimeoutError' ? 'timeout' : 'erro de rede')
  }
  return { status: resposta.status, cabecalhos: resposta.headers, corpo: texto ? JSON.parse(texto) : null }
}

// O tratador devolve { status, corpo, cabecalhos }, ou null para nunca responder.
export async function servir(tratador) {
  const servidor = http.createServer(async (req, res) => {
    let texto = ''
    for await (const parte of req) texto += parte
    let resposta
    try {
      resposta = await tratador({
        metodo: req.method,
        caminho: new URL(req.url, 'http://local').pathname,
        cabecalhos: req.headers,
        correlationId: req.headers['x-correlation-id'],
        texto,
      })
    } catch (erro) {
      console.error(erro)
      resposta = {
        status: 500,
        cabecalhos: { 'content-type': 'application/problem+json' },
        corpo: { type: 'about:blank', title: 'Internal Server Error', status: 500 },
      }
    }
    if (!resposta) return
    res.writeHead(resposta.status, { 'content-type': 'application/json', ...resposta.cabecalhos })
    res.end(resposta.corpo === undefined ? '' : JSON.stringify(resposta.corpo))
  })
  servidor.listen(0, '127.0.0.1')
  await once(servidor, 'listening')
  return {
    url: `http://127.0.0.1:${servidor.address().port}`,
    fechar: () => {
      servidor.closeAllConnections()
      servidor.close()
    },
  }
}
