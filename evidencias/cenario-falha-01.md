# Cenário 1: Pagamento sem resposta após possível autorização

| Campo | Preenchimento |
|---|---|
| **Cenário** | A: o fornecedor cobra, mas a resposta se perde. B: a requisição se perde antes da cobrança. Para Pedido, os dois casos parecem iguais. |
| **Hipótese** | O cliente recebe `PENDING` em até 800 ms. Depois, o pedido é confirmado com uma única cobrança. |
| **Preparação** | Node.js 24.23.0. Em `prototipo-ou-simulacao/`: `npm run cenario:1`. Uma compra de 2 unidades, 105,80 reais. |
| **Observação** | Ver abaixo e o [log completo](logs-ou-capturas/cenario-01.log). |
| **Conclusão** | A resposta perdida não gerou sucesso falso, pedido duplicado nem segunda cobrança. |
| **Limitação** | O fornecedor simulado deduplica pela chave; um real precisa oferecer o mesmo. As esperas da conciliação foram encurtadas. |
| **Próximo teste** | Derrubar Pagamento durante a conciliação e verificar se ela continua após o reinício. |

## Antes e depois

Horários de 29/12/2026 (UTC).

| Momento | Início | Resposta ao cliente | Até o estado final | Correlation ID |
|---|---|---|---|---|
| Antes, fornecedor saudável | 21:36:15.211 | `201 CONFIRMED` em 61 ms | Imediato | `bf9d154b-c5f1-448c-b171-a82992e3aabc` |
| Falha A | 21:36:15.247 | `201 PENDING` em 425 ms | `CONFIRMED` em 717 ms | `0d6ea831-1ae2-4fd4-bf8f-5a3961387556` |
| Falha B | 21:36:15.987 | `201 PENDING` em 409 ms | `CONFIRMED` em 602 ms | `68533b6f-09b4-4b22-9ae3-12f9744d5352` |

## Linha do tempo da falha A

| Horário | O que aconteceu |
|---|---|
| 21:36:15.247 | Pedido O-8042 registrado como `PENDING` |
| 21:36:15.250 | Reserva feita |
| 21:36:15.256 | Fornecedor cobra e a resposta se perde |
| 21:36:15.658 | Pagamento registra "resultado desconhecido" |
| 21:36:15.668 | Cliente repete com a mesma chave e recebe `200` com o mesmo pedido |
| 21:36:15.961 | A conciliação encontra a cobrança no fornecedor |
| 21:36:15.964 | Pedido passa a `CONFIRMED` |

## Totais

- **Tentativas:** 4 chamadas de autorização para 3 pedidos. A chamada extra é da falha B, em que nada havia sido cobrado.
- **Cobranças efetivas:** 3, uma por pedido.
- **Estado final:** os três pedidos `CONFIRMED`, com um `OrderConfirmed` cada nas falhas A e B.
- **Risco residual:** se o fornecedor ficar fora por muito tempo, o pedido chega aos limites de 30 min e 24 h, que não foram simulados.
