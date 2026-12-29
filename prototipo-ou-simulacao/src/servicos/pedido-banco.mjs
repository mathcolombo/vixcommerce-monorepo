import { DatabaseSync } from 'node:sqlite'

// Banco próprio de Pedido. Estado, evento (outbox) e tarefas mudam na mesma transação.
export function abrirBanco(arquivo = ':memory:') {
  const db = new DatabaseSync(arquivo)
  db.exec(`
    CREATE TABLE IF NOT EXISTS pedidos (
      numero INTEGER PRIMARY KEY,
      cliente TEXT NOT NULL, chave TEXT NOT NULL, resumo TEXT NOT NULL,
      status TEXT NOT NULL, motivo TEXT, itens TEXT NOT NULL, total INTEGER NOT NULL, moeda TEXT NOT NULL,
      token_pagamento TEXT, correlation_id TEXT NOT NULL, criado_em TEXT NOT NULL, atualizado_em TEXT NOT NULL,
      UNIQUE (cliente, chave)
    );
    CREATE TABLE IF NOT EXISTS outbox (seq INTEGER PRIMARY KEY, evento TEXT NOT NULL, publicado_em TEXT);
    CREATE TABLE IF NOT EXISTS tarefas (seq INTEGER PRIMARY KEY, pedido INTEGER NOT NULL, tipo TEXT NOT NULL, feita_em TEXT);
  `)
  const sql = {
    porChave: db.prepare('SELECT * FROM pedidos WHERE cliente = ? AND chave = ?'),
    porNumero: db.prepare('SELECT * FROM pedidos WHERE numero = ?'),
    pendentes: db.prepare("SELECT * FROM pedidos WHERE status = 'PENDING' ORDER BY numero"),
    total: db.prepare('SELECT count(*) AS n FROM pedidos'),
    ultimo: db.prepare('SELECT coalesce(max(numero), 8040) AS n FROM pedidos'),
    criar: db.prepare(`INSERT INTO pedidos (numero, cliente, chave, resumo, status, itens, total, moeda, token_pagamento, correlation_id, criado_em, atualizado_em)
      VALUES (?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?)`),
    // A referência de pagamento só é guardada enquanto o pedido está pendente.
    mudar: db.prepare("UPDATE pedidos SET status = ?, motivo = ?, atualizado_em = ?, token_pagamento = NULL WHERE numero = ? AND status = 'PENDING'"),
    gravarEvento: db.prepare('INSERT INTO outbox (evento) VALUES (?)'),
    proximoEvento: db.prepare('SELECT seq, evento FROM outbox WHERE publicado_em IS NULL ORDER BY seq LIMIT 1'),
    publicado: db.prepare('UPDATE outbox SET publicado_em = ? WHERE seq = ?'),
    gravarTarefa: db.prepare('INSERT INTO tarefas (pedido, tipo) VALUES (?, ?)'),
    tarefas: db.prepare('SELECT seq, pedido, tipo FROM tarefas WHERE feita_em IS NULL ORDER BY seq'),
    feita: db.prepare('UPDATE tarefas SET feita_em = ? WHERE seq = ?'),
  }
  const numero = (orderId) => Number(orderId.match(/^O-(\d+)$/)?.[1] ?? 0)
  const montar = (l) => l && {
    orderId: `O-${l.numero}`, status: l.status, ...(l.motivo && { rejectionReason: l.motivo }),
    items: JSON.parse(l.itens), totalCents: l.total, currency: l.moeda, createdAt: l.criado_em, updatedAt: l.atualizado_em,
    interno: { cliente: l.cliente, chave: l.chave, resumo: l.resumo, token: l.token_pagamento, correlationId: l.correlation_id },
  }

  return {
    porChave: (cliente, chave) => montar(sql.porChave.get(cliente, chave)),
    buscar: (orderId) => montar(sql.porNumero.get(numero(orderId))),
    pendentes: () => sql.pendentes.all().map(montar),
    total: () => sql.total.get().n,
    criar({ cliente, chave, resumo, items, totalCents, currency, token, correlationId, agora }) {
      const n = sql.ultimo.get().n + 1
      sql.criar.run(n, cliente, chave, resumo, JSON.stringify(items), totalCents, currency, token, correlationId, agora, agora)
      return this.buscar(`O-${n}`)
    },
    // Devolve null se o pedido já saiu de PENDING: um resultado repetido não tem efeito.
    mudarEstado(orderId, { status, motivo = null, agora, evento, tarefas = [] }) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const mudou = sql.mudar.run(status, motivo, agora, numero(orderId)).changes === 1
        if (mudou) {
          if (evento) sql.gravarEvento.run(JSON.stringify(evento))
          for (const tipo of tarefas) sql.gravarTarefa.run(numero(orderId), tipo)
        }
        db.exec('COMMIT')
        return mudou ? this.buscar(orderId) : null
      } catch (erro) {
        db.exec('ROLLBACK')
        throw erro
      }
    },
    proximoEvento() {
      const l = sql.proximoEvento.get()
      return l && { seq: l.seq, evento: JSON.parse(l.evento) }
    },
    marcarPublicado: (seq) => sql.publicado.run(new Date().toISOString(), seq),
    tarefasPendentes: () => sql.tarefas.all().map((t) => ({ seq: t.seq, tipo: t.tipo, orderId: `O-${t.pedido}` })),
    concluirTarefa: (seq) => sql.feita.run(new Date().toISOString(), seq),
  }
}
