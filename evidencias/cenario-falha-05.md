# Cenário 5: queda de Pedido

| Campo | Preenchimento |
|---|---|
| **Cenário** | Pedido roda em um processo próprio e é encerrado com `SIGKILL` em três pontos: antes de publicar o evento, antes de marcá-lo como publicado e depois da cobrança. |
| **Hipótese** | Ao voltar com o mesmo banco, Pedido publica o que faltava e conclui o pedido, sem repetir cobrança nem mensagem. |
| **Preparação** | Node.js 24.23.0, com SQLite embutido. Em `prototipo-ou-simulacao/`: `npm run cenario:5`. |
| **Observação** | Ver abaixo e o [log completo](logs-ou-capturas/cenario-05.log). |
| **Conclusão** | O outbox evitou a perda do evento, e a chave de idempotência evitou a segunda cobrança. |
| **Limitação** | Só Pedido caiu. Os demais serviços e o broker continuaram no ar, em memória. Não simula falta de energia. |
| **Próximo teste** | Duas instâncias de Pedido publicando do mesmo outbox. |

## Antes e depois

Horários de 29/12/2026 (UTC).

| Momento | Queda | No banco ao cair | Após voltar | Da queda à verificação | Correlation ID |
|---|---|---|---|---|---|
| Antes, sem queda | | | `CONFIRMED`, 1 publicação | | `7fa73dd7-f769-483e-ad02-6652dd62f9a0` |
| A: gravou, não publicou | 21:35:13.677 | `CONFIRMED`, 1 evento não publicado | Evento publicado 1 vez | 143 ms | `bd637c8a-d360-4f01-8691-c4791ee0e0af` |
| B: publicou, não marcou | 21:35:14.522 | `CONFIRMED`, 1 evento não marcado | Evento publicado 2 vezes, mesmo `eventId` | 140 ms | `79e91242-407c-4825-b7f8-ed8f293962c9` |
| C: cobrou, não gravou | 21:35:15.339 | `PENDING`, nenhum evento | Retomado e `CONFIRMED` | 157 ms | `b19cfd40-ebca-496c-b703-b16308cb5012` |

## O que o cliente viu

- **Quedas A e B:** recebeu `201 CONFIRMED` antes da queda.
- **Queda C:** a conexão caiu, sem resposta. Ao repetir com a mesma chave, recebeu `200` com o mesmo pedido, já confirmado.

## Totais

- **Cobranças:** 4 para 4 pedidos.
- **Mensagens:** uma por pedido. Na queda B, Notificação descartou a repetição às 21:35:14.650.
- **Estado final:** todos os pedidos `CONFIRMED` e nenhum evento pendente no outbox.
- **Risco residual:** enquanto Pedido está fora, ninguém compra e os eventos gravados esperam.
