# Cenário 3: Notificação indisponível

| Campo | Preenchimento |
|---|---|
| **Cenário** | Notificação fica fora do ar durante uma compra. Depois, o broker entrega o mesmo evento duas vezes. |
| **Hipótese** | A compra é confirmada normalmente. A mensagem sai quando o serviço volta, uma única vez. |
| **Preparação** | Node.js 24.23.0. Em `prototipo-ou-simulacao/`: `npm run cenario:3`. |
| **Observação** | Ver abaixo e o [log completo](logs-ou-capturas/cenario-03.log). |
| **Conclusão** | A falha não chegou ao checkout nem a Parceiros. O evento foi preservado e a repetição, descartada. |
| **Limitação** | O broker está em memória, então não provamos que o evento sobrevive a uma queda do próprio broker. |
| **Próximo teste** | Derrubar Notificação entre enviar a mensagem e registrar o `eventId`. |

## Antes e depois

Horários de 29/12/2026 (UTC).

| Momento | Início | Compra | Mensagem | Correlation ID |
|---|---|---|---|---|
| Antes | 21:35:04.737 | `CONFIRMED` | Enviada em 24 ms | `929413be-97bd-4d40-878d-b03ee99941ba` |
| Durante a falha | 21:35:04.771 | `CONFIRMED` em 18 ms | Não enviada; evento aguardando | `fef34f1b-ed62-4766-8d2f-860f75d06031` |
| Depois | 21:35:05.503 | Sem alteração | Enviada às 21:35:06.017 | O mesmo |

## Linha do tempo da falha

Evento `ad9cb41d-e969-4341-b61e-d5ccdd1499e3`:

| Horário | O que aconteceu |
|---|---|
| 21:35:04.782 | Primeira entrega falha; evento preservado |
| 21:35:04.785 | Parceiros entrega o webhook normalmente |
| 21:35:04.888 | Segunda entrega falha |
| 21:35:05.089 | Terceira entrega falha |
| 21:35:05.236 | Quarta entrega falha |
| 21:35:05.503 | Notificação volta |
| 21:35:06.017 | Quinta entrega funciona e a mensagem é enviada |
| 21:35:06.033 | O mesmo evento chega outra vez e é descartado |

## Totais

- **Tentativas de entrega:** 5, sendo 4 com falha.
- **Duração total:** 1.235 ms da primeira falha até a mensagem, com esperas encurtadas.
- **Mensagens enviadas para o pedido:** 1.
- **Estado final:** pedido `CONFIRMED`, sem alteração durante todo o teste.
- **Risco residual:** se Notificação cair logo após enviar e antes de registrar o `eventId`, a mensagem pode sair duas vezes.
