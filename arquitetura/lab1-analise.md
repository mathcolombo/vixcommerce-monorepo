# Lab 1: análise de limites

> As decisões do grupo estão na seção 5. O ADR-001 foi aceito.
>
> **[F]** fato do roteiro · **[H]** hipótese nossa · **[D]** decisão da dupla

## 1. Inventário inicial

### Termos

| Termo | Significado |
|---|---|
| Oferta | Produto com atributos e preço exibido [F] |
| Carrinho | Seleção ainda sem compromisso de compra [H] |
| Pedido | Intenção de compra, com itens e estado [F] |
| Reserva | Quantidade separada para um pedido, com prazo de validade [H] |
| Autorização | Resposta do fornecedor de pagamento permitindo a cobrança [H] |
| Conciliação | Descobrir o resultado real de um pagamento sem resposta conclusiva [H] |
| Cotação | Valor do frete e previsão de entrega, válidos por um período [H] |
| Parceiro | ERP, marketplace ou operador logístico [F] |

### Comandos e eventos

| Contexto | Comandos | Eventos |
|---|---|---|
| Catálogo | Alterar oferta, alterar preço | `PriceChanged` |
| Pedido | Criar pedido, cancelar pedido | `OrderConfirmed`, `OrderRejected`, `OrderCancelled` |
| Estoque | Reservar, renovar, baixar e liberar reserva | `StockReserved`, `ReservationExpired` |
| Pagamento | Autorizar, consultar resultado, estornar | `PaymentAuthorized`, `PaymentDeclined` |
| Entrega | Cotar entrega | Nenhum nesta versão |
| Notificação | Enviar mensagem | Nenhum nesta versão |
| Parceiros | Entregar webhook, reenviar webhook | Nenhum nesta versão |

Só `OrderConfirmed` vem do roteiro [F]. Os demais nomes são hipóteses [H].

### Invariantes

| # | Regra | Quem garante |
|---|---|---|
| I1 | A mesma chave de idempotência, com o mesmo conteúdo, nunca cria dois pedidos | Pedido |
| I2 | Um pedido só é confirmado com reserva válida e pagamento autorizado | Pedido |
| I3 | O pedido vale pelo preço que o cliente viu ao fazê-lo e não muda quando o catálogo muda | Pedido |
| I4 | A soma das reservas ativas nunca supera a quantidade disponível | Estoque |
| I5 | Um pedido tem no máximo uma cobrança efetiva | Pagamento |
| I6 | Pagamento sem resposta é "desconhecido", nunca "aprovado" nem "recusado" | Pagamento |
| I7 | Falha de notificação ou de parceiro não altera o estado do pedido | Pedido |

## 2. Contextos candidatos

| Contexto | Linguagem e regras que justificam o agrupamento |
|---|---|
| Catálogo | Oferta, atributo, preço exibido |
| Pedido | Carrinho, checkout, itens, estado da compra |
| Estoque | Disponibilidade, reserva, validade |
| Pagamento | Autorização, recusa, conciliação, estorno |
| Entrega | Cotação, prazo, transportadora |
| Notificação | Canal, modelo de mensagem, destinatário |
| Parceiros | Assinatura, quota, reenvio, formato externo |

**Carrinho e checkout ficam em Pedido [D].** O checkout é uma operação do pedido, não uma capacidade com dados próprios. O carrinho ainda não tem regras que justifiquem autonomia.

## 3. Teste de granularidade

### Checkout

1. Pedido recebe a intenção com a chave de idempotência, confere o preço visto na cópia local e grava o estado `PENDENTE`.
2. Pedido solicita a reserva a Estoque.
3. Com a reserva feita, Pedido solicita a autorização a Pagamento.
4. Com ambas atendidas, Pedido grava `CONFIRMADO` e publica `OrderConfirmed`.
5. Notificação e Parceiros reagem ao evento.

**Trade-off:** perdemos a transação única de banco. Em troca, um fornecedor de pagamento lento não prende o banco de Estoque.

**Ajuste:** reservar antes de autorizar. Assim evitamos cobrar por um item sem estoque, ao custo de segurar o item por alguns instantes.

### Cancelamento

| Situação | Tratamento |
|---|---|
| Pedido `PENDENTE`, pagamento não solicitado | Liberar a reserva |
| Pagamento autorizado | Solicitar estorno e liberar a reserva |
| Pagamento desconhecido | Registrar o cancelamento solicitado, conciliar e só então estornar, se houve cobrança |

**Trade-off:** o cancelamento deixa de ser imediato e exige compensação em outros contextos.

### Falha

| Falha | Resultado seguro |
|---|---|
| Estoque indisponível | Pedido não é confirmado e nenhum pagamento é solicitado |
| Pagamento autorizou, mas a resposta se perdeu | Pedido continua `PENDENTE`; Pagamento concilia pelo mesmo identificador, nos prazos da seção 5.2 |
| Pagamento recusado | Pedido vira `REJEITADO` e a reserva é liberada |
| Reserva expira durante a conciliação | Tentar nova reserva; sem estoque, estornar e rejeitar |
| Notificação fora do ar | Pedido segue confirmado; o evento é processado depois |

**Ajuste:** a reserva precisa ser renovável, senão a conciliação de um pagamento lento viola I2.

## 4. Perguntas obrigatórias

**Em quais pontos o mesmo termo muda de significado?**

| Termo | Muda assim |
|---|---|
| Preço | Em Catálogo, valor atual; em Pedido, valor visto e congelado na compra; em Pagamento, valor a autorizar |
| Item | Em Catálogo, oferta descrita; em Pedido, linha comprada; em Estoque, SKU com quantidade |
| Confirmação | Em Estoque, reserva feita; em Pagamento, cobrança autorizada; em Pedido, compra concluída |
| Cliente | Em Pedido, comprador; em Notificação, destinatário |
| Entrega | Em Entrega, transporte do produto; em Notificação e Parceiros, chegada da mensagem |

**Quem pode aceitar ou rejeitar mudanças em cada conjunto de dados?**
Somente o contexto com autoridade, listado no [context map](context-map.md). Os outros pedem a mudança por contrato e nunca escrevem no banco alheio.

**Quais capacidades mudam, escalam ou falham de forma diferente?**

- Catálogo escala por leitura e muda com frequência [F].
- Estoque sofre concorrência por um mesmo item, sobretudo em campanhas [F/H].
- Pagamento falha por causa de um fornecedor externo e pode perder respostas [F].
- Entrega tem latência variável e aceita dado degradado [F].
- Notificação e Parceiros toleram atraso, mas Parceiros tem quotas [F].

**Qual dependência continua existindo após a separação?**
Pedido ainda precisa de Estoque e Pagamento para confirmar. A separação isola dados e falhas, mas não elimina essa dependência de negócio. Todos também dependem da compatibilidade dos contratos.

**Que evidência futura faria o grupo revisar o limite escolhido?**
Os gatilhos estão no [ADR-001](ADR-001.md#evidências-e-gatilho-de-revisão).

## 5. Decisões do grupo

| # | Tema | Decisão | Situação |
|---|---|---|---|
| 1 | Preço no checkout | Pedido usa uma cópia local. Vale o preço visto pelo cliente ao fazer o pedido. | Decidido |
| 2 | Tempo em `PENDENTE` | Conciliação automática por 30 min, depois tratamento manual, com limite de 24 h | Decidido |
| 3 | Dados de contato | Ficam em um cadastro externo; `customerId` é só uma referência | Decidido |
| 4 | Fidelidade | Fora do escopo; futura consumidora de `OrderConfirmed` | Decidido |
| 5 | Quantidade de serviços | Seis | Decidido |
| 6 | Frete | Entrega é dona do valor. Nesta versão ele fica fora do total do pedido | Decidido |

### 5.1 Regra do preço

1. A requisição informa o preço unitário visto e a versão desse preço.
2. Pedido confere o par na sua cópia local, que guarda também os preços recentes. O valor enviado pelo cliente nunca é aceito sem conferência.
3. Se o preço é o atual, ou deixou de valer há no máximo 30 min [H], Pedido o congela e segue.
4. Se é mais antigo, Pedido recusa e devolve o preço atual para nova confirmação.
5. Se a versão ainda não chegou à cópia local, Pedido pede nova tentativa, sem trocar o preço em silêncio.

**Trade-off:** a loja pode honrar por alguns minutos um preço que acabou de subir. Em troca, o cliente nunca paga um valor diferente do que viu.

### 5.2 Tempo em `PENDENTE`

| Momento | O que acontece |
|---|---|
| Fim do orçamento de 800 ms | O cliente recebe "pedido em processamento" |
| Até 30 min [H] | Pagamento concilia automaticamente e a reserva é renovada |
| De 30 min a 24 h [H] | O caso vai para uma fila manual, com alerta; a reserva continua |
| Em 24 h [H] | O pedido é rejeitado e a reserva, liberada. Pagamento segue conciliando e estorna se descobrir uma cobrança |

O limite de 24 h encerra o pedido, mas não afirma que o pagamento falhou (I6).

**Referências de mercado**, consultadas em 29/12/2026:

| Referência | Prazo | O que mede |
|---|---|---|
| [VTEX, Pix](https://help.vtex.com/pt/announcements/2025-02-20-pix-nova-configuracao-do-tempo-de-expiracao-do-qr-code) | 15 a 60 min | Validade do QR Code |
| [Stripe Checkout](https://docs.stripe.com/payments/checkout/managing-limited-inventory) | 30 min a 24 h; padrão de 24 h | Validade da sessão, usada para devolver estoque |
| [Adobe Commerce](https://experienceleague.adobe.com/en/docs/commerce-admin/stores-sales/order-management/orders/order-scheduled-operations) | 8 h por padrão | Vida de pedido com pagamento pendente |
| [Mercado Pago, Pix](https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/websites/pix) | 1 dia por padrão | Validade do pagamento |
| [Mercado Pago, análise](https://www.mercadopago.com.co/developers/en/docs/checkout-api-payments/response-handling/query-results) | Menos de 2 dias úteis | Pagamento em processamento ou revisão manual |

Quase todas medem o tempo dado ao cliente para pagar. O nosso caso é outro: não sabemos se o fornecedor já cobrou. Por isso elas servem de ordem de grandeza, e os números adotados continuam sendo hipóteses.

### 5.3 Regra do frete

- **Dono do valor:** Entrega. Loja e app pedem a cotação antes da compra.
- **Nesta versão:** `totalCents` soma só os itens, e a cobrança do frete está fora da fatia. Os dois contratos dizem isso.
- **Próximo passo previsto:** Entrega assina a cotação, com valor e validade. O cliente a envia no pedido, e Pedido confere a assinatura sem chamar Entrega. O checkout não ganha outra dependência.
- **Estimativa não é cobrável:** se Entrega degradar, a tela mostra uma estimativa. Só uma cotação válida poderia entrar no total.

**Trade-off:** a fatia fica menor e focada em Estoque e Pagamento, mas não representa o valor final de uma compra com frete.

**Risco residual:** alguém ler `totalCents` como total com frete. Por isso o campo é descrito nos contratos.

### 5.4 Validade da reserva

- A reserva vale 15 min [H], e Pedido a renova a cada 5 min enquanto o pagamento é desconhecido.
- Uma reserva abandonada vence sozinha e devolve o estoque.
- Se Pedido desistir, uma reserva atrasada que chegue depois não tem efeito.
- Se a reserva se perder e não houver saldo, o pedido é rejeitado e a cobrança, estornada.
- Após a confirmação, a reserva é baixada do saldo.

## 6. Critérios de aceite

| Critério | Onde está atendido |
|---|---|
| Nenhum contexto possui responsabilidades incompatíveis | Seção 2 e context map |
| Cada dado crítico possui autoridade explícita | Context map, tabela principal |
| As relações indicam direção e mecanismo | Context map, tabela de relações |
| O ADR contém consequência negativa e alternativa real | ADR-001 |
| O desenho explica por que a quantidade de serviços é adequada | Context map, última seção |

A dupla aceitou as decisões do Lab 1 em 29/12/2026.
