# Lab 3: política de resiliência

> Aceita pela dupla em 29/12/2026. **[F]** fato do roteiro · **[H]** hipótese nossa
>
> Os 800 ms vêm do roteiro. Os demais números são hipóteses pedagógicas. Os que a simulação usa estão em [politica.mjs](../prototipo-ou-simulacao/src/politica.mjs).

**Princípio:** limitar o impacto sem fabricar sucesso. Quando não sabemos o resultado, o sistema diz que não sabe.

## 1. Orçamento do checkout

| Etapa | Prazo máximo | Observação |
|---|---|---|
| Estoque | 200 ms | Soma de todas as tentativas |
| Pagamento | 450 ms | Uma tentativa; o serviço espera o fornecedor por até 400 ms |
| Resposta ao cliente | 50 ms | Reservados no fim |
| Margem | 100 ms | Validação, banco e variações de rede |
| **Total** | **800 ms [F]** | |

- **Notificação e Parceiros** consomem 0 ms: reagem depois, por evento.
- **Entrega** é cotada antes do checkout, então fica fora desta conta.

## 2. Matriz de política

| Dependência | Deadline | Retry | Isolamento/breaker | Fallback |
|---|---|---|---|---|
| **Estoque** | 200 ms no total, 60 ms por tentativa | Até 3 tentativas, com espera crescente de base 20 ms e jitter | 20 chamadas simultâneas; breaker abre após 5 falhas seguidas e testa após 2 s | Não há substituto: rejeita com `STOCK_UNAVAILABLE`, sem cobrar |
| **Pagamento** | 450 ms; 400 ms no fornecedor | Nenhum durante o checkout. Depois, conciliação com espera de até 5 s, que cresce até 1 min | 20 chamadas simultâneas em Pedido; breaker em Pagamento, voltado ao fornecedor | Pedido fica `PENDING` até a conciliação |
| **Notificação** | Fora do checkout | Consumidor repete com espera de até 1 s, que cresce até 1 min | Posição própria no broker, sem afetar outros consumidores | Evento preservado e processado depois |
| **Entrega** | 150 ms, antes do checkout | Nenhum | No BFF: 10 chamadas simultâneas; breaker próprio, com os mesmos parâmetros do de Estoque | Última cotação válida, marcada como estimativa, ou "prazo a confirmar" |
| **Parceiros** | 2 s por envio, fora do checkout | Até 5 tentativas, respeitando `Retry-After` | Uma fila por parceiro, com um envio por vez | Tratamento manual após a última tentativa |

Entrega não foi implementada na simulação.

### Requisito, trade-off, risco e evidência

| Dependência | Requisito atendido | Trade-off aceito | Risco residual | Evidência esperada |
|---|---|---|---|---|
| **Estoque** | Não vender sem saldo nem sobrecarregar um serviço em falha | Vendas recusadas enquanto Estoque não responde | Recusas por até 2 s após a volta | Poucas tentativas, nenhuma cobrança e nenhuma reserva presa: [cenário 2](../evidencias/cenario-falha-02.md) |
| **Pagamento** | Não cobrar duas vezes nem inventar um resultado | O cliente pode sair sem a confirmação | Fornecedor fora do ar por muito tempo | `PENDING` em até 800 ms e uma só cobrança: [cenário 1](../evidencias/cenario-falha-01.md) |
| **Notificação** | Não bloquear a confirmação | A mensagem pode atrasar | Mensagem repetida se Notificação cair antes de registrar o envio | Evento preservado e repetição descartada: [cenário 3](../evidencias/cenario-falha-03.md) |
| **Entrega** | Aceitar dado degradado | O cliente pode ver uma estimativa | A estimativa ser lida como promessa | A tela abre com Entrega fora do ar. Não testada |
| **Parceiros** | Respeitar as quotas | O parceiro recebe com atraso | Webhook parado até o tratamento manual | `Retry-After` respeitado e limite de tentativas: [cenário 4](../evidencias/cenario-falha-04.md) |

### Validade da reserva

A reserva vale 15 min e é renovada a cada 5 min enquanto o pedido está `PENDING` [H]. Ela protege contra dois casos: um pedido abandonado e uma resposta lenta de Estoque. As regras estão no [Lab 1](lab1-analise.md#54-validade-da-reserva).

As chamadas em segundo plano (renovar, baixar, liberar e estornar) repetem com espera de até 1 min e não usam o breaker do checkout.

### O que não se repete

- Erros `4xx`, exceto `429`: repetir a mesma requisição daria o mesmo resultado.
- Chamadas recusadas pelo breaker ou pelo limite de simultâneas.
- Autorização de pagamento dentro do checkout: não cabe outra tentativa no orçamento.

Repetir a autorização mais tarde é seguro porque o `orderId` serve de chave no fornecedor. **Isso supõe um fornecedor que deduplica pela chave [H].**

### Quem repete

Só a aplicação que faz a chamada. Gateway e mesh ficam com **zero** retries. Assim, uma compra gera no máximo 3 tentativas de reserva, e não as 27 do exemplo do roteiro.

### Throttling

- **Entrada:** o gateway limita cada cliente a 10 requisições por segundo [H] e responde `429` com `Retry-After`, como no contrato OpenAPI. Não foi simulado.
- **Saída:** a fila de cada parceiro para enquanto durar o `Retry-After`.

## 3. Experimentos

| Falha injetada | Resultado medido | Evidência |
|---|---|---|
| Pagamento sem resposta | `PENDING` em 425 ms; confirmado depois, com uma única cobrança | [Cenário 1](../evidencias/cenario-falha-01.md) |
| Estoque com 503 ou lento | Um 503 isolado foi absorvido; em falha contínua, 5 tentativas em vez de até 60; a lentidão não prendeu estoque | [Cenário 2](../evidencias/cenario-falha-02.md) |
| Notificação indisponível | Compra confirmada em 18 ms; mensagem enviada depois, uma só vez | [Cenário 3](../evidencias/cenario-falha-03.md) |
| 429 do parceiro | 5 webhooks entregues com 7 envios; limite de 5 tentativas respeitado | [Cenário 4](../evidencias/cenario-falha-04.md) |
| Queda de Pedido | Derrubado em três pontos; nenhum evento perdido e nenhuma cobrança repetida | [Cenário 5](../evidencias/cenario-falha-05.md) |

**Os testes detectam a falta da proteção?** Sim. Em cópias do código, removemos uma proteção por vez, e o cenário correspondente falhou:

| Proteção removida | O que aconteceu |
|---|---|
| Chave estável no fornecedor | Cobrança duplicada |
| Breaker de Estoque | Mais de 5 tentativas durante a falha |
| Descarte por `eventId` | Mensagem repetida |
| Respeito ao `Retry-After` | Reenvio antes do prazo pedido |
| Registro da liberação em Estoque | Reserva atrasada prende o estoque |
| Renovação da reserva | Outro cliente leva o item |
| Estorno | Cobrança mantida em pedido rejeitado |
| Evento gravado na mesma transação | Evento perdido na queda |
| Retomada dos pedidos pendentes | Pedido cobrado fica parado |

## 4. Conclusões e riscos

- **O orçamento coube.** Mesmo com dois 503 de Estoque e o pagamento sem resposta na mesma compra, a resposta saiu em até 800 ms.
- **O breaker tem um custo.** Após Estoque voltar, compras ainda podem ser recusadas por até 2 s. Uma pausa menor recupera antes, mas pressiona mais um serviço frágil.
- **A fila por parceiro também.** Um webhook problemático atrasa os seguintes do mesmo parceiro.
- **Revisão da política.** O teste com Estoque lento mostrou que uma reserva podia ficar presa. Por isso, acrescentamos a validade e o registro da liberação. Os demais parâmetros foram mantidos, mas vêm de uma máquina local, não de carga real.

### O que a simulação não cobre

- **Queda dos outros serviços:** só Pedido tem banco e foi derrubado. Estoque, Pagamento, Notificação, Parceiros e o broker ficam em memória.
- **Prazos longos:** a passagem para tratamento manual em 30 min e a rejeição em 24 h não foram implementadas.
- **Escala:** não houve teste de carga nem várias instâncias.
- **Esperas reais:** conciliação, reenvios e validade da reserva foram encurtados. Prazos, tentativas e breakers do checkout são os da política.
