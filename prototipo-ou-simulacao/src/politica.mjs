// Política do Lab 3. Todos os números são hipóteses pedagógicas, exceto o
// orçamento de 800 ms, que vem do roteiro.
const minuto = 60_000

export const politica = {
  checkout: { orcamentoMs: 800, reservaParaResponderMs: 50 },
  estoque: {
    prazoTotalMs: 200,
    prazoTentativaMs: 60,
    tentativas: 3,
    backoffBaseMs: 20,
    simultaneas: 20,
    breaker: { falhas: 5, pausaMs: 2000 },
  },
  reserva: { validadeMs: 15 * minuto, renovacaoMs: 5 * minuto },
  pagamento: { prazoMs: 450, simultaneas: 20, reenvioMs: 5000 },
  fornecedor: {
    prazoMs: 400,
    breaker: { falhas: 5, pausaMs: 2000 },
    conciliacao: { inicialMs: 5000, maximoMs: minuto },
  },
  segundoPlano: { prazoMs: 1000, inicialMs: 1000, maximoMs: minuto },
  consumidor: { inicialMs: 1000, maximoMs: minuto },
  webhook: { prazoMs: 2000, tentativas: 5, inicialMs: 1000, maximoMs: 5 * minuto },
  preco: { toleranciaMs: 30 * minuto },
}

// Só as esperas em segundo plano são encurtadas, para a simulação durar segundos.
// Prazos, tentativas e breakers do checkout são os da política.
export const politicaAcelerada = {
  ...politica,
  reserva: { validadeMs: 1200, renovacaoMs: 300 },
  pagamento: { ...politica.pagamento, reenvioMs: 300 },
  fornecedor: { ...politica.fornecedor, conciliacao: { inicialMs: 300, maximoMs: 1000 } },
  segundoPlano: { prazoMs: 1000, inicialMs: 100, maximoMs: 1000 },
  consumidor: { inicialMs: 200, maximoMs: 1000 },
  webhook: { ...politica.webhook, inicialMs: 200, maximoMs: 1000 },
}
