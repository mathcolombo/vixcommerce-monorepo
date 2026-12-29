# Jornada do checkout

Fatia vertical escolhida: **Pedido, Estoque e Pagamento**, com Notificação e Parceiros reagindo ao evento. É o que a [simulação](../prototipo-ou-simulacao/) executa.

Nos diagramas, seta cheia é chamada síncrona, seta tracejada é resposta e seta com ponta aberta é mensagem assíncrona.

## Caminho feliz

```mermaid
sequenceDiagram
    autonumber
    actor C as Cliente
    participant P as Pedido
    participant E as Estoque
    participant G as Pagamento
    participant F as Fornecedor externo
    participant B as Broker
    participant N as Notificação
    participant R as Parceiros

    C->>P: POST /v1/orders + Idempotency-Key
    P->>P: Confere chave e preço visto, grava PENDING
    P->>E: Reservar (até 200 ms)
    E-->>P: Reserva feita
    P->>G: Autorizar (até 450 ms)
    G->>F: Cobrar, com orderId como chave
    F-->>G: Autorizado
    G-->>P: AUTHORIZED
    P->>P: Grava CONFIRMED e evento no outbox
    P-->>C: 201, status CONFIRMED
    P->>E: Baixar a reserva do saldo
    P-)B: OrderConfirmed
    B-)N: OrderConfirmed
    B-)R: OrderConfirmed
    Note over N,R: Descartam repetição pelo eventId
```

A publicação do evento não faz parte da resposta: ela pode ocorrer antes ou depois de o cliente receber o `201`.

## Resposta perdida do pagamento

```mermaid
sequenceDiagram
    autonumber
    actor C as Cliente
    participant P as Pedido
    participant E as Estoque
    participant G as Pagamento
    participant F as Fornecedor externo
    participant B as Broker

    P->>G: Autorizar
    G->>F: Cobrar, com orderId como chave
    F--xG: Cobrou, mas a resposta se perdeu
    G-->>P: Resultado desconhecido
    P-->>C: 201, status PENDING
    C->>P: Repete com a mesma chave
    P-->>C: 200, o mesmo pedido
    loop Conciliação
        G->>F: Houve cobrança para este orderId?
    end
    F-->>G: Sim, autorizada
    G-)B: PaymentAuthorized
    B-)P: PaymentAuthorized
    P->>E: Renovar a reserva
    E-->>P: Reserva válida
    P->>P: Grava CONFIRMED e evento no outbox
    P-)B: OrderConfirmed
```

Se o fornecedor disser que não houve cobrança, Pagamento autoriza com a mesma chave. Se a reserva tiver se perdido e não houver mais saldo, Pedido rejeita a compra e pede o estorno.

## Quem manda em cada dado

| Dado | Autoridade | Quem mais usa | Como recebe |
|---|---|---|---|
| Pedido e seu estado | Pedido | Cliente | [OpenAPI](../contratos/openapi.yaml) |
| Preço congelado | Pedido | Pagamento | Chamada interna, como valor a cobrar |
| Preço atual | Catálogo | Pedido | Evento; na simulação, uma lista fixa |
| Reserva e saldo | Estoque | Pedido | Resposta da chamada interna |
| Valor do frete | Entrega | Loja e app | Cotação antes da compra; fora do total nesta versão |
| Resultado da cobrança | Pagamento | Pedido | Resposta ou evento |
| Compra confirmada | Pedido | Notificação e Parceiros | [AsyncAPI](../contratos/asyncapi.yaml) |

## Contrato e código

O [teste de conformidade](../contratos/teste-conformidade.mjs) sobe a simulação e compara respostas e eventos reais com os contratos. Em 29/12/2026, todas as verificações passaram. Ele confere status, cabeçalhos, formato e campos não documentados.

**Não foram exercitados:** `403` e `429`, que dependem de escopos e do gateway, `500` nas duas operações e `503` na consulta.

As chamadas internas e os eventos de Pagamento não têm contrato formal. O escopo pede um OpenAPI e um AsyncAPI, e priorizamos os que têm consumidores fora do checkout.

## Roteiro para explicar em três minutos

1. **O problema (30 s):** uma compra depende de Estoque e de um fornecedor de pagamento instável.
2. **O caminho feliz (60 s):** mostrar o primeiro diagrama. Destacar que a reserva vem antes da cobrança e que o evento não segura a resposta.
3. **A falha (60 s):** rodar `npm run cenario:1`. Mostrar o `PENDING`, a repetição com a mesma chave e a cobrança única.
4. **O custo (30 s):** estados intermediários, conciliação e mais operação, em troca de isolamento.
