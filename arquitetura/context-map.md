# Context map da VixCommerce

> O grupo aceitou os seis serviços e a cópia local de preços. Os mecanismos seguem as [decisões do Lab 2](lab2-comunicacao.md).

## Diagrama

Seta contínua: chamada síncrona, de quem chama para quem responde. Seta tracejada: mensagem assíncrona, de quem publica para quem recebe.

```mermaid
flowchart LR
    CLI["Loja e app"]
    CAT["Catálogo"]
    PED["Pedido<br/>(carrinho e checkout)"]
    EST["Estoque"]
    PAG["Pagamento"]
    ENT["Entrega"]
    NOT["Notificação"]
    PAR["Parceiros"]
    CAD["Cadastro de clientes<br/>(externo)"]
    PSP["Fornecedor de pagamento"]
    TRA["Transportadoras"]
    EXT["ERP e marketplace"]

    CLI -->|"consultar ofertas"| CAT
    CLI -->|"criar e consultar pedido"| PED
    CLI -->|"cotar entrega"| ENT
    PED -->|"reservar, baixar, liberar"| EST
    PED -->|"autorizar, estornar"| PAG
    CAT -.->|"PriceChanged"| PED
    PAG -.->|"resultado conciliado"| PED
    PED -.->|"OrderConfirmed"| NOT
    PED -.->|"OrderConfirmed"| PAR
    NOT -->|"consultar contato"| CAD
    PAG -->|"API externa"| PSP
    ENT -->|"API externa"| TRA
    PAR -.->|"webhook assinado"| EXT
```

## Contextos

| Contexto | Responsabilidade e invariantes | Dados sob autoridade | Relações/contratos |
|---|---|---|---|
| **Catálogo** | Manter ofertas e preço exibido. Só ele altera o preço atual. | Oferta, atributos, preço atual | Publica `PriceChanged` |
| **Pedido** | Conduzir a compra. Não duplica pedido (I1), só confirma com reserva e autorização (I2) e congela o preço visto pelo cliente (I3). | Carrinho, pedido, itens, preço congelado, estado, chave de idempotência. A cópia de preços é só leitura: a autoridade é de Catálogo. | Atende loja e app; chama Estoque e Pagamento; publica `OrderConfirmed` |
| **Estoque** | Controlar disponibilidade. Nunca reserva além do disponível (I4). | Saldo, reservas e validade | Atende Pedido |
| **Pagamento** | Autorizar e conciliar. No máximo uma cobrança efetiva (I5); resposta perdida é resultado desconhecido (I6). | Tentativas, autorizações, estornos, referência do fornecedor | Atende Pedido; adapta o fornecedor externo; publica o resultado conciliado |
| **Entrega** | Cotar e prever. Estimativa é sempre identificada como tal. | Cotações, validade e valor do frete | Atende loja e app, direto ou pelo BFF; adapta transportadoras |
| **Notificação** | Enviar e-mail, SMS e push. O mesmo evento não gera mensagem repetida. | Envios, modelos, situação por canal. E-mail e telefone pertencem ao cadastro externo. | Consome `OrderConfirmed`; consulta o contato pelo `customerId` |
| **Parceiros** | Entregar webhooks. Assina, respeita quotas e limita reenvios. | Assinaturas, quotas, histórico de webhooks | Consome `OrderConfirmed`; envia webhook |

## Relações

| Origem → destino | Mecanismo | Padrão | Por quê |
|---|---|---|---|
| Pedido → Estoque | REST síncrono, idempotente | Cliente/fornecedor | Pedido precisa saber se há reserva antes de cobrar |
| Pedido → Pagamento | REST síncrono com prazo, idempotente | Cliente/fornecedor | O caso comum responde na hora; o atraso vira conciliação |
| Pagamento → Pedido | Evento | Linguagem publicada | Informa o resultado descoberto após a resposta perdida |
| Loja e app → Catálogo, Pedido e Entrega | REST síncrono, pelo gateway | Linguagem publicada | São as interações iniciadas pelo cliente. A cotação vem antes da compra e aceita estimativa |
| Notificação → cadastro de clientes | REST síncrono, fora do checkout | Conformista | O contato pertence a outro sistema; se ele falhar, o evento é processado de novo |
| Catálogo → Pedido | Evento | Linguagem publicada | Alimenta a cópia local de preços e evita depender de Catálogo durante o checkout |
| Pedido → Notificação e Parceiros | Evento `OrderConfirmed` | Linguagem publicada | As reações não podem bloquear a confirmação |
| Pagamento → fornecedor externo | API do fornecedor | Camada anticorrupção | Impede que os termos do fornecedor vazem para o domínio |
| Entrega → transportadoras | API da transportadora | Camada anticorrupção | Cada transportadora tem um formato |
| Parceiros → ERP e marketplace | Webhook assinado | Camada anticorrupção | Contratos externos são heterogêneos |

## Por que esta quantidade de serviços

São **sete contextos em seis serviços**. Contexto é um limite de linguagem e regras; serviço é uma unidade de implantação. Um não obriga o outro.

| Serviço | Contextos | Motivo |
|---|---|---|
| Catálogo | Catálogo | Volume de leitura muito diferente do restante |
| Pedido | Pedido | Mantém o estado da compra em um só lugar |
| Estoque | Estoque | Concorrência própria por item |
| Pagamento | Pagamento | Risco e falhas de um fornecedor externo |
| Entrega | Entrega | Latência variável, com degradação aceitável |
| Integrações de saída | Notificação e Parceiros, em módulos separados | Ambos só reagem a eventos, toleram atraso e ficam fora do checkout |

- **Por que não menos:** juntar Pedido, Estoque e Pagamento uniria falhas e cargas distintas. O [ADR-001](ADR-001.md) trata dessa escolha.
- **Por que não mais:** carrinho, checkout, reserva e conciliação são operações de um contexto. Separá-las criaria chamadas de rede sem criar autonomia.
- **Quando revisar:** se quotas ou filas de Parceiros atrasarem as notificações, os dois módulos devem virar serviços separados.

**Hipótese:** a VixCommerce tem equipes suficientes para operar seis serviços. Isso se refere à empresa do caso, não à dupla que faz o trabalho. Com uma única equipe pequena, um monólito modular com os mesmos contextos seria mais adequado.

O cadastro de clientes é um sistema externo e não entra na conta. O frete é tratado na [regra do frete](lab1-analise.md#53-regra-do-frete).

O protótipo não precisa dos seis. A [fatia escolhida](jornada-checkout.md) usa Pedido, Estoque e Pagamento, com Notificação e Parceiros reagindo ao evento.
