import { createHash, randomUUID } from 'node:crypto'
import { chamar, servir } from '../http.mjs'
import { Breaker, Bulkhead, RecusaLocal, comRetry, espera, esperar } from '../resiliencia.mjs'
import { abrirBanco } from './pedido-banco.mjs'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const problema = (status, tipo, title, extra = {}, cabecalhos = {}) => ({
  status,
  cabecalhos: { 'content-type': 'application/problem+json', ...cabecalhos },
  corpo: { type: tipo ? `https://vixcommerce.example/problemas/${tipo}` : 'about:blank', title, status, ...extra },
})

const ordenar = (v) =>
  Array.isArray(v) ? v.map(ordenar)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordenar(v[k])]))
      : v
const digest = (corpo) => createHash('sha256').update(JSON.stringify(ordenar(corpo))).digest('hex')

function formatoInvalido(c) {
  const inteiro = (n, min, max) => Number.isInteger(n) && n >= min && n <= max
  const texto = (t, max) => typeof t === 'string' && t.length >= 1 && t.length <= max
  if (!c || typeof c !== 'object' || !Array.isArray(c.items) || !inteiro(c.items.length, 1, 100)) return 'items inválido'
  if (c.currency !== 'BRL') return 'currency deve ser BRL'
  if (!texto(c.paymentMethodToken, 200)) return 'paymentMethodToken inválido'
  for (const i of c.items) {
    if (!texto(i?.sku, 40) || !inteiro(i.quantity, 1, 999)) return 'item inválido'
    if (!inteiro(i.seenPrice?.amountCents, 0, Number.MAX_SAFE_INTEGER) || !inteiro(i.seenPrice?.version, 1, Number.MAX_SAFE_INTEGER)) {
      return 'seenPrice inválido'
    }
  }
  if (new Set(c.items.map((i) => i.sku)).size !== c.items.length) return 'SKU repetido'
  return null
}

// precos: { SKU: [{ version, amountCents, valeuAte }] }, da mais antiga para a atual.
// aoPassar existe só para os cenários derrubarem o processo em um ponto exato.
export async function criarPedido({ log, politica, precos, urlEstoque, urlPagamento, broker, arquivoBanco, aoPassar = () => {} }) {
  const banco = abrirBanco(arquivoBanco)
  const emExecucao = new Set()
  let ativo = true

  const breakerEstoque = new Breaker({
    ...politica.estoque.breaker,
    aoMudar: (estado) => log('pedido', `breaker do estoque: ${estado}`),
  })
  const bulkheadEstoque = new Bulkhead(politica.estoque.simultaneas)
  const bulkheadPagamento = new Bulkhead(politica.pagamento.simultaneas)

  const publico = ({ interno, ...pedido }) => pedido
  const pendente = (pedido) => banco.buscar(pedido.orderId).status === 'PENDING'

  // Estado, evento e tarefas são gravados juntos. Só depois algo sai do serviço.
  function mudarEstado(pedido, status, { motivo, tarefas } = {}) {
    const { correlationId, cliente } = pedido.interno
    const agora = new Date().toISOString()
    const evento = status === 'CONFIRMED' && {
      eventId: randomUUID(), eventType: 'OrderConfirmed', occurredAt: agora, orderId: pedido.orderId, correlationId,
      data: { customerId: cliente, items: pedido.items, totalCents: pedido.totalCents, currency: pedido.currency },
    }
    if (!banco.mudarEstado(pedido.orderId, { status, motivo, agora, evento, tarefas })) return
    log('pedido', `estado ${status}`, correlationId, { orderId: pedido.orderId, ...(motivo && { rejectionReason: motivo }) })
    setImmediate(() => { void publicarPendentes(); void executarTarefas() })
  }
  const confirmar = (pedido) => mudarEstado(pedido, 'CONFIRMED', { tarefas: ['baixar'] })

  // Publicador do outbox: publica e só então marca. Uma queda entre os dois repete o mesmo evento.
  let publicando = false
  async function publicarPendentes() {
    if (publicando) return
    publicando = true
    let falhas = 0
    for (let item; ativo && (item = banco.proximoEvento());) {
      const { evento, seq } = item
      aoPassar('evento-gravado')
      try {
        await broker.publicar(evento)
      } catch (erro) {
        log('pedido', 'publicação falhou, evento continua no outbox', evento.correlationId, { eventId: evento.eventId, motivo: erro.message })
        await esperar(espera(++falhas, politica.segundoPlano))
        continue
      }
      falhas = 0
      aoPassar('evento-publicado')
      banco.marcarPublicado(seq)
      log('pedido', 'evento publicado', evento.correlationId, { orderId: evento.orderId, eventId: evento.eventId })
    }
    publicando = false
  }

  function conferirPrecos(items) {
    const vencidos = []
    for (const { sku, seenPrice } of items) {
      const historico = precos[sku]
      if (!historico) return problema(422, 'invalid-order', 'Pedido inválido', { detail: `O item ${sku} não existe.` })
      const atual = historico.at(-1)
      if (seenPrice.version > atual.version) {
        return problema(503, 'price-not-synced', 'Preço em atualização', {}, { 'retry-after': '1' })
      }
      const visto = historico.find((p) => p.version === seenPrice.version)
      if (visto && visto.amountCents !== seenPrice.amountCents) {
        return problema(422, 'invalid-order', 'Pedido inválido', { detail: `O preço de ${sku} não corresponde à versão.` })
      }
      if (!visto || (visto !== atual && Date.now() - visto.valeuAte > politica.preco.toleranciaMs)) {
        vencidos.push({ sku, amountCents: atual.amountCents, version: atual.version })
      }
    }
    return vencidos.length ? problema(409, 'price-changed', 'O preço mudou', { currentPrices: vencidos }) : null
  }

  const chamarEstoque = (pedido, metodo, prazoMs, acao = '') =>
    chamar(`${urlEstoque}/reservations/${pedido.orderId}${acao}`, {
      metodo, prazoMs, correlationId: pedido.interno.correlationId,
      corpo: metodo === 'PUT' ? { items: pedido.items.map(({ sku, quantity }) => ({ sku, quantity })) } : undefined,
    })

  // Reserva, renova ou refaz uma reserva vencida: Estoque decide pelo estado atual.
  const manterReserva = (pedido) => chamarEstoque(pedido, 'PUT', politica.segundoPlano.prazoMs)

  const pedirPagamento = (pedido, prazoMs) =>
    bulkheadPagamento.executar(() => chamar(`${urlPagamento}/payments/${pedido.orderId}`, {
      metodo: 'PUT', prazoMs, correlationId: pedido.interno.correlationId,
      corpo: { amountCents: pedido.totalCents, paymentMethodToken: pedido.interno.token },
    }))

  // Efeitos em outros serviços. Ficam no banco até terminar, então sobrevivem a uma queda.
  const tarefas = {
    async liberar(pedido) {
      const r = await chamarEstoque(pedido, 'DELETE', politica.segundoPlano.prazoMs)
      return r.status < 500
    },
    async baixar(pedido) {
      const baixa = () => chamarEstoque(pedido, 'POST', politica.segundoPlano.prazoMs, '/commit')
      let r = await baixa()
      if (r.status === 404) {
        const nova = await manterReserva(pedido)
        if (nova.status === 409) {
          log('pedido', 'ALERTA: reserva venceu sem saldo após a confirmação, tratamento manual', pedido.interno.correlationId, { orderId: pedido.orderId })
          return true
        }
        r = await baixa()
      }
      return r.status === 200
    },
    async estornar(pedido) {
      const r = await chamar(`${urlPagamento}/payments/${pedido.orderId}/refund`, {
        metodo: 'POST', prazoMs: politica.segundoPlano.prazoMs, correlationId: pedido.interno.correlationId,
      })
      return r.status < 300
    },
  }
  const emAndamento = new Set()
  function executarTarefas() {
    for (const { seq, tipo, orderId } of banco.tarefasPendentes()) {
      if (emAndamento.has(seq)) continue
      emAndamento.add(seq)
      void insistir(seq, tipo, banco.buscar(orderId))
    }
  }
  async function insistir(seq, tipo, pedido) {
    for (let n = 1; ativo; n++) {
      try {
        if (await tarefas[tipo](pedido)) {
          banco.concluirTarefa(seq)
          emAndamento.delete(seq)
          return
        }
      } catch { /* repete */ }
      await esperar(espera(n, politica.segundoPlano))
    }
  }

  // Resultado que chega depois da resposta ao cliente: a reserva pode ter vencido.
  // Lança erro se Estoque não responder, para quem chamou tentar de novo.
  async function concluir(pedido, pagamento) {
    if (!pendente(pedido)) return
    if (pagamento === 'DECLINED') {
      return mudarEstado(pedido, 'REJECTED', { motivo: 'PAYMENT_DECLINED', tarefas: ['liberar'] })
    }
    if (pagamento !== 'AUTHORIZED') return
    const reserva = await manterReserva(pedido)
    if (reserva.status === 409) return semReserva(pedido)
    if (reserva.status >= 300) throw new Error(`estoque respondeu ${reserva.status}`)
    confirmar(pedido)
  }

  // Perdemos a reserva e não há saldo. Pode haver cobrança, então o estorno é sempre pedido.
  const semReserva = (pedido) =>
    mudarEstado(pedido, 'REJECTED', { motivo: 'OUT_OF_STOCK', tarefas: ['liberar', 'estornar'] })

  // Enquanto o pedido está PENDING: renova a reserva e pergunta pelo pagamento.
  // As duas operações são idempotentes, e o evento de Pagamento apenas antecipa o resultado.
  async function acompanhar(pedido, { esperarAntes = 0 } = {}) {
    let pausa = esperarAntes
    while (ativo) {
      await esperar(pausa)
      if (!ativo || !pendente(pedido)) return
      pausa = politica.pagamento.reenvioMs
      try {
        const reserva = await manterReserva(pedido)
        if (!pendente(pedido)) return
        if (reserva.status === 409) return semReserva(pedido)
        if (reserva.status >= 300) continue
        const r = await pedirPagamento(pedido, politica.pagamento.prazoMs)
        if (r.status === 200) await concluir(pedido, r.corpo.status)
        // Pagamento já assumiu a conciliação: basta renovar a reserva.
        if (r.status === 202) pausa = politica.reserva.renovacaoMs
      } catch { /* repete */ }
    }
  }

  async function processar(pedido, limite) {
    const { correlationId } = pedido.interno
    const { orderId } = pedido
    const { prazoTotalMs, prazoTentativaMs, tentativas, backoffBaseMs } = politica.estoque
    let enviou = false
    let reserva
    try {
      reserva = await comRetry(
        (prazoMs) => bulkheadEstoque.executar(() => breakerEstoque.executar(() => {
          enviou = true
          return chamarEstoque(pedido, 'PUT', prazoMs)
        })),
        {
          prazoTotalMs, prazoTentativaMs, tentativas, backoffBaseMs,
          aoFalhar: (tentativa, erro) => log('pedido', 'reserva falhou', correlationId, { orderId, tentativa, motivo: erro.message }),
        },
      )
    } catch (erro) {
      if (erro instanceof RecusaLocal) log('pedido', 'reserva não enviada', correlationId, { orderId, motivo: erro.message })
      // Se alguma tentativa saiu, a reserva pode existir ou ainda chegar.
      return mudarEstado(pedido, 'REJECTED', { motivo: 'STOCK_UNAVAILABLE', tarefas: enviou ? ['liberar'] : [] })
    }
    if (reserva.status === 409) return mudarEstado(pedido, 'REJECTED', { motivo: 'OUT_OF_STOCK' })
    if (reserva.status >= 300) throw new Error(`estoque respondeu ${reserva.status}`)

    const restante = limite - Date.now() - politica.checkout.reservaParaResponderMs
    let esperarAntes = politica.pagamento.reenvioMs
    try {
      const r = await pedirPagamento(pedido, Math.min(politica.pagamento.prazoMs, restante))
      aoPassar('pagamento-respondido')
      if (r.status >= 500) throw new Error(`pagamento respondeu ${r.status}`)
      // A reserva acabou de ser feita e vale muito mais que os 800 ms do checkout.
      if (r.corpo.status === 'AUTHORIZED') return confirmar(pedido)
      if (r.corpo.status === 'DECLINED') return await concluir(pedido, 'DECLINED')
      esperarAntes = politica.reserva.renovacaoMs
    } catch (erro) {
      log('pedido', 'pagamento não acusou recebimento', correlationId, { orderId, motivo: erro.message })
    }
    log('pedido', 'segue PENDING, sem afirmar sucesso nem falha', correlationId, { orderId })
    void acompanhar(pedido, { esperarAntes })
  }

  async function criar({ cabecalhos, texto }, cliente, correlationId) {
    const inicio = Date.now()
    const chave = cabecalhos['idempotency-key']
    if (!chave) return problema(400, 'missing-idempotency-key', 'Chave de idempotência ausente')
    if (chave.length < 16 || chave.length > 64) return problema(400, 'invalid-idempotency-key', 'Chave de idempotência inválida')
    let corpo
    try { corpo = JSON.parse(texto) } catch { return problema(400, 'malformed-json', 'JSON malformado') }

    const responder = (status, orderId) => ({
      status, corpo: publico(banco.buscar(orderId)), cabecalhos: { location: `/v1/orders/${orderId}` },
    })
    const resumo = digest(corpo)
    const anterior = banco.porChave(cliente, chave)
    if (anterior) {
      if (anterior.interno.resumo !== resumo) return problema(422, 'idempotency-key-reused', 'Chave de idempotência reutilizada')
      if (emExecucao.has(anterior.orderId)) return problema(409, 'request-in-progress', 'Requisição em andamento')
      log('pedido', 'repetição reconhecida, nenhum pedido criado', correlationId, { orderId: anterior.orderId })
      return responder(200, anterior.orderId)
    }
    const invalido = formatoInvalido(corpo)
    if (invalido) return problema(422, 'invalid-order', 'Pedido inválido', { detail: invalido })
    const erroDePreco = conferirPrecos(corpo.items)
    if (erroDePreco) return erroDePreco

    const items = corpo.items.map(({ sku, quantity, seenPrice }) => ({ sku, quantity, unitPriceCents: seenPrice.amountCents }))
    const pedido = banco.criar({
      cliente, chave, resumo, items, correlationId, currency: corpo.currency, token: corpo.paymentMethodToken,
      totalCents: items.reduce((s, i) => s + i.quantity * i.unitPriceCents, 0), agora: new Date(inicio).toISOString(),
    })
    emExecucao.add(pedido.orderId)
    log('pedido', 'estado PENDING', correlationId, { orderId: pedido.orderId })
    try {
      await processar(pedido, inicio + politica.checkout.orcamentoMs)
    } finally {
      emExecucao.delete(pedido.orderId)
    }
    return responder(201, pedido.orderId)
  }

  broker.assinar?.('pedido', ['PaymentAuthorized', 'PaymentDeclined'], async (evento) => {
    const pedido = banco.buscar(evento.orderId)
    if (pedido) await concluir(pedido, evento.eventType === 'PaymentAuthorized' ? 'AUTHORIZED' : 'DECLINED')
  })

  const servidor = await servir(async (req) => {
    const correlationId = UUID.test(req.correlationId ?? '') ? req.correlationId : randomUUID()
    // Autenticação simulada: "Bearer demo-<cliente>". Não valida assinatura nem escopo.
    const cliente = req.cabecalhos.authorization?.match(/^Bearer demo-(.+)$/)?.[1]
    const orderId = req.caminho.match(/^\/v1\/orders\/([^/]+)$/)?.[1]
    let r
    if (!cliente) r = problema(401, null, 'Unauthorized', {}, { 'www-authenticate': 'Bearer' })
    else if (req.metodo === 'POST' && req.caminho === '/v1/orders') r = await criar(req, cliente, correlationId)
    else if (req.metodo === 'GET' && orderId) {
      const pedido = banco.buscar(orderId)
      r = pedido?.interno.cliente === cliente
        ? { status: 200, corpo: publico(pedido), cabecalhos: { 'cache-control': 'no-store' } }
        : problema(404, 'order-not-found', 'Pedido não encontrado')
    } else r = problema(404, null, 'Not Found')
    if (r.status >= 400) r.corpo.correlationId = correlationId
    r.cabecalhos = { ...r.cabecalhos, 'x-correlation-id': correlationId }
    return r
  })

  // Retomada após uma queda: o que ficou no banco volta a andar.
  for (const pedido of banco.pendentes()) {
    log('pedido', 'retomando pedido PENDING do banco', pedido.interno.correlationId, { orderId: pedido.orderId })
    void acompanhar(pedido)
  }
  void publicarPendentes()
  executarTarefas()

  return { ...servidor, banco, fechar() { ativo = false; servidor.fechar() } }
}
