# Cenário 4: 429 do parceiro

| Campo | Preenchimento |
|---|---|
| **Cenário** | A: o ERP aceita 2 webhooks por segundo e chegam 5 pedidos juntos. B: o ERP responde 429 sempre. |
| **Hipótese** | Os reenvios respeitam o `Retry-After`, nada se perde e as tentativas têm limite. |
| **Preparação** | Node.js 24.23.0. Em `prototipo-ou-simulacao/`: `npm run cenario:4`. O ERP simulado confere a assinatura do webhook. |
| **Observação** | Ver abaixo e o [log completo](logs-ou-capturas/cenario-04.log). |
| **Conclusão** | A quota do parceiro só atrasou os webhooks. O checkout não foi afetado. |
| **Limitação** | Um só parceiro e fila em memória. O tratamento manual é apenas uma lista. |
| **Próximo teste** | Dois parceiros, um deles bloqueado, para confirmar que as filas são independentes. |

## Antes e depois

Horários de 29/12/2026 (UTC).

| Momento | Início | Webhooks | Envios | Respostas 429 | Duração total | Resultado |
|---|---|---|---|---|---|---|
| Antes, sem limite | 21:35:06.368 | 1 | 1 | 0 | 55 ms | Entregue |
| Falha A | 21:35:06.437 | 5 | 7 | 2 | 2.172 ms | Todos entregues |
| Falha B | 21:35:08.613 | 1 | 5 | 5 | 4.278 ms | Tratamento manual |

A duração vai do início do passo, incluindo a compra, até o último webhook.

## Um reenvio da falha A

Correlation ID `c5fb9af0-3aad-4b19-9e33-6189996439a6`:

| Horário | O que aconteceu |
|---|---|
| 21:35:06.509 | ERP responde 429 com `Retry-After: 1` |
| 21:35:06.514 | Reenvio agendado para 1.051 ms depois |
| 21:35:07.571 | Webhook entregue na segunda tentativa |

## Limite de tentativas na falha B

Correlation ID `515f377a-ef20-4f7d-aa07-82ea803a2b2c`:

| Horário | O que aconteceu |
|---|---|
| 21:35:08.624 | Primeira resposta 429 |
| 21:35:12.890 | Quinta resposta 429 |
| 21:35:12.891 | Webhook enviado para tratamento manual |

## Totais

- **Intervalos na falha B:** 1.055, 1.091, 1.073 e 1.046 ms, sempre acima do 1 s pedido.
- **Estado final:** todos os pedidos `CONFIRMED`; um webhook em tratamento manual.
- **Risco residual:** o ERP fica sem saber de um pedido até alguém reenviar o webhook.
