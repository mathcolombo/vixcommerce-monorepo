// Um consumidor que só conhece o contrato atual recebe três versões do evento.
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import Ajv from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'

const doc = parse(readFileSync(new URL('./asyncapi.yaml', import.meta.url), 'utf8'))
const schema = doc.components.schemas.OrderConfirmedPayload
const exemplo = doc.components.messages.OrderConfirmed.examples[0].payload

const ajv = new Ajv({ allErrors: true })
addFormats(ajv)
const consumidorAtual = ajv.compile(schema)

const comOpcional = structuredClone(exemplo)
comOpcional.data.salesChannel = 'mobile'

const renomeado = structuredClone(exemplo)
renomeado.data.amountCents = renomeado.data.totalCents
delete renomeado.data.totalCents

const casos = [
  ['Evento atual', exemplo, true],
  ['Campo opcional adicionado (salesChannel)', comOpcional, true],
  ['Campo obrigatório renomeado (totalCents para amountCents)', renomeado, false],
]

let falhas = 0
for (const [nome, evento, esperado] of casos) {
  const aceito = consumidorAtual(evento)
  const motivo = aceito ? '' : ` (${ajv.errorsText(consumidorAtual.errors)})`
  const ok = aceito === esperado
  if (!ok) falhas++
  console.log(`${ok ? 'OK   ' : 'FALHA'} ${nome}: ${aceito ? 'aceito' : 'rejeitado'}${motivo}`)
}
process.exit(falhas ? 1 : 0)
