import test from 'node:test'
import assert from 'node:assert/strict'
import { Breaker, Bulkhead, RecusaLocal, comRetry, esperar } from '../src/resiliencia.mjs'

const ok = async () => ({ status: 200 })
const erro503 = async () => ({ status: 503 })

test('breaker abre, permite um único teste e fecha', async () => {
  const b = new Breaker({ falhas: 2, pausaMs: 30 })
  await b.executar(erro503)
  await b.executar(erro503)
  await assert.rejects(b.executar(ok), RecusaLocal)
  await esperar(40)
  const teste = b.executar(async () => { await esperar(10); return { status: 200 } })
  await assert.rejects(b.executar(ok), RecusaLocal)
  await teste
  assert.equal(b.estado, 'fechado')
})

test('breaker reabre se o teste falha', async () => {
  const b = new Breaker({ falhas: 1, pausaMs: 20 })
  await b.executar(erro503)
  await esperar(30)
  await b.executar(erro503)
  assert.equal(b.estado, 'aberto')
})

test('bulkhead recusa acima do limite e libera a vaga', async () => {
  const b = new Bulkhead(1)
  const primeira = b.executar(() => esperar(10))
  await assert.rejects(b.executar(ok), RecusaLocal)
  await primeira
  await b.executar(ok)
})

test('retry respeita tentativas e prazo total', async () => {
  let n = 0
  const p = { tentativas: 3, prazoTotalMs: 1000, prazoTentativaMs: 50, backoffBaseMs: 1 }
  await assert.rejects(comRetry(async () => { n++; return { status: 503 } }, p))
  assert.equal(n, 3)
  const inicio = performance.now()
  await assert.rejects(comRetry(async (ms) => { await esperar(ms); throw new Error('timeout') }, { ...p, tentativas: 99, prazoTotalMs: 120 }))
  assert.ok(performance.now() - inicio < 200)
})

test('retry não repete erro do cliente nem recusa local', async () => {
  let n = 0
  const p = { tentativas: 3, prazoTotalMs: 1000, prazoTentativaMs: 50, backoffBaseMs: 1 }
  assert.equal((await comRetry(async () => { n++; return { status: 409 } }, p)).status, 409)
  await assert.rejects(comRetry(async () => { n++; throw new RecusaLocal() }, p))
  assert.equal(n, 2)
})
