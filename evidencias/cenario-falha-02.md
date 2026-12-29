# Cenário 2: Estoque com 503 transitório e com lentidão

| Campo | Preenchimento |
|---|---|
| **Cenário** | A: um único 503. B: 503 contínuo durante 20 compras seguidas. C: Estoque só responde depois de 500 ms. |
| **Hipótese** | Falha curta é absorvida por retry. Falha contínua gera poucas tentativas, nenhuma cobrança e recuperação automática. Uma reserva atrasada não prende o estoque. |
| **Preparação** | Node.js 24.23.0. Em `prototipo-ou-simulacao/`: `npm run cenario:2`. |
| **Observação** | Ver abaixo e o [log completo](logs-ou-capturas/cenario-02.log). |
| **Conclusão** | Retry resolve o erro isolado, o breaker evita a tempestade e a liberação anula a reserva que chega tarde. |
| **Limitação** | As compras foram feitas em sequência, por um único processo. Com várias instâncias, cada uma teria seu breaker. |
| **Próximo teste** | Lentidão com muitas compras simultâneas, para observar o limite de chamadas. |

## Antes e depois

Horários de 29/12/2026 (UTC).

| Momento | Início | Resultado | Duração | Tentativas de reserva | Correlation ID |
|---|---|---|---|---|---|
| Antes, Estoque saudável | 21:35:01.267 | `CONFIRMED` | 55 ms | 1 | `b6f13414-cef6-42d8-bd69-779e6b6515cd` |
| Falha A, um 503 | 21:35:01.298 | `CONFIRMED` | 21 ms | 2 | `e9e25cc1-5ebe-4549-b210-3dec0154bd89` |
| Falha B, 20 compras | 21:35:01.313 | 20 `REJECTED`, `STOCK_UNAVAILABLE` | No máximo 55 ms cada, 124 ms no total | 5 no total | Um por compra, no log |
| Depois, passada a pausa de 2 s | 21:35:03.442 | `CONFIRMED` | 14 ms | 1 | `e3ded146-9d90-43de-b0df-d853e22419d4` |
| Falha C, Estoque lento | 21:35:03.475 | `REJECTED`, `STOCK_UNAVAILABLE` | 206 ms | 3 | `be16425c-6eac-49b7-845b-962a7a0654a8` |

A primeira compra inclui a abertura das conexões e o aquecimento do processo, então a duração dela não serve de comparação.

## Abertura do breaker na falha B

| Horário | Correlation ID | O que aconteceu |
|---|---|---|
| 21:35:01.316 a 21:35:01.333 | `f231e4f3-ee53-4b64-b838-e3c460813339` | Três tentativas com 503 |
| 21:35:01.339 e 21:35:01.354 | `36031a0a-6ece-40c0-9ab1-ca42b716d046` | Mais duas tentativas com 503 |
| 21:35:01.355 | | Breaker abre após 5 falhas seguidas |
| 21:35:01.393 em diante | | As 18 compras seguintes não chamam Estoque |

## Reserva atrasada na falha C

| Horário | O que aconteceu |
|---|---|
| 21:35:03.677 | Terceiro timeout; pedido O-8064 é rejeitado, sem cobrança |
| 21:35:03.682 | Estoque registra a liberação |
| 21:35:03.976 a 21:35:04.144 | As três reservas atrasadas chegam e são ignoradas |
| 21:35:04.380 | Nenhuma unidade presa pelo pedido rejeitado |

## Totais

- **Tentativas na falha B:** 5, contra até 60 sem o breaker (20 compras com 3 tentativas).
- **Cobranças solicitadas nas falhas B e C:** nenhuma.
- **Estado final:** pedidos das falhas B e C rejeitados e sem reserva; as demais compras confirmadas.
- **Risco residual:** vendas perdidas enquanto Estoque está fora e por até 2 s depois que ele volta. O cliente pode comprar de novo com outra chave.
