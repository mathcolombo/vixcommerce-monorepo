# Lab 2: comunicação e contratos

> Decisões aceitas pela dupla em 29/12/2026. **[F]** fato do roteiro · **[H]** hipótese nossa
>
> Contratos: [openapi.yaml](../contratos/openapi.yaml) e [asyncapi.yaml](../contratos/asyncapi.yaml)

## 1. Matriz de interação

| Interação | Consumidor | Resposta | Volume | Forma dos dados | Falha tolerável |
|---|---|---|---|---|---|
| Catálogo público | Navegadores, apps e buscadores [H] | Imediata | Muitas leituras [F], volume muito alto [H] | Oferta igual para todos | Dado com alguns segundos de atraso [H] |
| Reserva de estoque | Pedido | Imediata, com prazo | Médio [H], com picos em campanhas [F] | Pequena e fixa | Nenhuma confirmação sem reserva |
| Tela móvel | App da VixCommerce | Imediata | Médio [H] | Junta pedido, oferta e entrega | Partes da tela podem faltar |
| Pedido confirmado | Notificação e Parceiros | Não espera | Um por compra | Fato já ocorrido | Atraso sim, perda não |
| ERP parceiro | Sistema de outra empresa | Só confirma o recebimento | Baixo [H], com quotas [F] | Formato por parceiro [F] | Atraso e reenvio |

## 2. Matriz de decisão

| Interação | Mecanismo | Justificativa | Alternativa rejeitada | Risco residual |
|---|---|---|---|---|
| **Catálogo público** | REST com cache HTTP | As respostas são iguais para todos, então CDN e navegador absorvem a maior parte da carga | GraphQL: consultas variáveis dificultam o cache compartilhado | Cliente pode ver preço antigo; a versão do preço trata isso no checkout |
| **Reserva de estoque** | REST interno síncrono: `PUT /reservations/{orderId}` | Pedido precisa da resposta antes de cobrar. Repetir o `PUT` do mesmo pedido não duplica a reserva | gRPC: oferece prazos e tipos nativos, mas acrescenta ferramentas para uma única chamada pequena | Estoque fora do ar impede confirmar |
| **Tela móvel** | REST em um BFF | Uma chamada devolve a tela pronta e o BFF omite o que falhar | GraphQL: útil com muitas telas e clientes diferentes, o que ainda não temos | O BFF pode acumular regra de negócio; ele só deve compor dados |
| **Pedido confirmado** | Evento `OrderConfirmed` | Pedido não espera nem conhece os consumidores | Chamada REST a cada consumidor: a falha de um deles afetaria o checkout | Evento repetido; o consumidor descarta pelo `eventId` |
| **ERP parceiro** | Webhook assinado | O parceiro recebe por HTTP comum, sem acesso ao nosso broker | Consulta periódica pelo ERP: gera atraso e chamadas vazias | Parceiro fora do ar por muito tempo exige reenvio manual |

### Requisito, trade-off e evidência de cada escolha

| Interação | Requisito atendido | Trade-off aceito | Evidência esperada | Situação |
|---|---|---|---|---|
| **Catálogo público** | Suportar muitas leituras e picos de campanha | Resposta pode estar alguns segundos atrasada | A maior parte das leituras é atendida pelo cache | Não testada, fora da fatia |
| **Reserva de estoque** | Não vender sem saldo | O checkout espera por Estoque | Compras simultâneas nunca superam o saldo; repetir não duplica | Demonstrada nos [testes](../evidencias/logs-ou-capturas/testes-unidade.log) |
| **Tela móvel** | Mostrar o pedido com uma chamada em rede móvel | Mais um serviço para manter | Com Entrega fora do ar, a tela ainda mostra o pedido | Não testada, fora da fatia |
| **Pedido confirmado** | Notificação não bloqueia a confirmação | Consumidores ficam atrasados em relação a Pedido | A compra é confirmada com Notificação fora do ar, e o evento não se perde | Demonstrada nos cenários [3](../evidencias/cenario-falha-03.md) e [5](../evidencias/cenario-falha-05.md) |
| **ERP parceiro** | Integrar parceiros com quotas e formatos próprios | O reenvio e a assinatura ficam por nossa conta | `429` é respeitado, com tentativas limitadas | Demonstrada no [cenário 4](../evidencias/cenario-falha-04.md) |

**Quando rever a reserva:** se a latência de rede e serialização pesar no orçamento de 800 ms, ou se surgirem várias chamadas internas, gRPC volta à mesa.

### Regras do webhook

- A assinatura HMAC cobre o corpo e o horário do envio. O parceiro recusa mensagens antigas.
- O `eventId` acompanha todos os reenvios, para o parceiro descartar repetições.
- Resposta `2xx` encerra a entrega. Em `429`, respeitamos `Retry-After`; em `5xx` ou timeout, reenviamos com espera crescente e limite de tentativas.
- Parceiros traduz o evento para o formato externo. O evento interno não é exposto diretamente.

## 3. Decisões do contrato HTTP

| Situação | Resposta | Motivo |
|---|---|---|
| Pedido registrado, com qualquer resultado | `201` e `Location` | O recurso existe; `status` diz se a compra foi confirmada |
| Repetição com a mesma chave e o mesmo conteúdo | `200` com o estado atual | Nada foi criado de novo |
| Mesma chave ainda em execução | `409` | Evita processar a compra em paralelo |
| Preço visto venceu | `409` com o preço atual | O cliente precisa confirmar |
| Chave reutilizada com outro conteúdo | `422` | É erro do cliente, não uma repetição |
| Preço ainda não sincronizado | `503` com `Retry-After` | É uma condição temporária nossa |

- **Resposta perdida:** o cliente repete com a mesma chave e recebe o pedido original. A chave não expira, para respeitar a invariante I1.
- **Pedido rejeitado:** a rejeição é definitiva, e a mesma chave devolve a mesma resposta. Após uma falha curta de Estoque, o cliente pode comprar de novo com outra chave. Preferimos isso a deixar o pedido esperando sem saber se há produto.
- **Comprador:** o exemplo do roteiro traz `customerId` no corpo. Nós o obtemos do token, para que ninguém compre em nome de outro cliente.
- **Pagamento:** o corpo leva só uma referência opaca, nunca dados do cartão.

| Estado no Lab 1 | No contrato |
|---|---|
| `PENDENTE` | `PENDING` |
| `CONFIRMADO` | `CONFIRMED` |
| `REJEITADO` | `REJECTED` |
| Cancelado | `CANCELLED` (a operação de cancelar está fora deste contrato) |

## 4. Decisões do contrato assíncrono

| Tema | Decisão |
|---|---|
| Entrega | Ao menos uma vez |
| Duplicação | Mesmo `eventId`; o consumidor descarta |
| Ordem | Só entre eventos do mesmo pedido |
| Replay | Retenção de 7 dias [H] |
| Publicação | Outbox: evento e confirmação são gravados na mesma transação |
| Conteúdo | Itens e total, sem contato, endereço ou pagamento |

O contrato usa Kafka como exemplo, porque retenção e ordem por chave atendem a essas regras. A simulação usa um broker em memória.

## 5. Relatório de validação

Executado em 29/12/2026, em uma instalação limpa, com `npm install` e `npm test` dentro de `contratos/`.

| Verificação | Ferramenta | Resultado |
|---|---|---|
| `openapi.yaml` (OpenAPI 3.1.1) | Redocly CLI 2.99.0 | Válido, sem avisos |
| `asyncapi.yaml` (AsyncAPI 3.1.0) | AsyncAPI CLI 6.3.1 | Válido, sem avisos |
| Exemplo do evento contra o schema | Teste próprio, com Ajv | Aceito |
| Campo opcional adicionado | Teste próprio, com Ajv | Aceito |
| Campo obrigatório renomeado | Teste próprio, com Ajv | Rejeitado, como esperado |

**Controle:** colocamos erros de propósito nos exemplos. O Redocly acusou o erro como aviso; o AsyncAPI CLI não o percebeu. Por isso, o teste próprio também confere o exemplo do evento.

**A implementação segue os contratos?** Isso é verificado à parte, pelo [teste de conformidade](jornada-checkout.md#contrato-e-código), que também roda no `npm test`.

O roteiro cita a OpenAPI 3.2.0 como referência. Usamos a 3.1.1 porque nenhum recurso novo é necessário e as ferramentas a suportam amplamente.

### Compatibilidade

| Mudança | Efeito em quem usa o contrato atual | Como publicar |
|---|---|---|
| Adicionar o campo opcional `salesChannel` | Nenhum, se o consumidor ignora campos desconhecidos | Na mesma versão |
| Renomear `totalCents` para `amountCents` | Quebra: o campo obrigatório desaparece | Novo canal `v2` em paralelo, migração e só então retirada do `v1` |

O teste simula um consumidor que valida o evento pelo contrato atual. **Ele não prova que consumidores reais se comportam assim.** Um consumidor que rejeita campos desconhecidos quebraria até com o campo opcional.

Por isso, o número da versão (SemVer) apenas comunica a intenção. Antes de mudar, é preciso levantar quem consome cada campo e testar com esses consumidores. Outro exemplo: um novo valor em `status` não altera a estrutura, mas pode quebrar um cliente que só trata os quatro atuais.

## 6. Decisões confirmadas pela dupla

1. **REST na reserva:** gRPC fica rejeitado por enquanto, com o gatilho de revisão da seção 2.
2. **BFF sem GraphQL:** aceito. A posição completa está em [gateway, mesh e BFF](gateway-mesh-bff.md).
3. **Itens no evento:** são enviados, para o ERP não precisar consultar Pedido.

O padrão outbox está no [ADR-002](ADR-002.md).
