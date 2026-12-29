# VixCommerce

Trabalho do módulo Arquitetura de Microserviços e Gerenciamento de APIs.

## Integrantes

- Matheus Colombo
- Carlos Eduardo Ferreira

## Papéis

Cada pessoa acumula dois papéis, com troca a cada etapa.

| Etapa | Facilitador e modelador | Contratos e evidências |
|---|---|---|
| Lab 1 | Matheus | Carlos Eduardo |
| Lab 2 | Carlos Eduardo | Matheus |
| Lab 3 | Matheus | Carlos Eduardo |
| Trabalho integrado | Carlos Eduardo | Matheus |

## Conteúdo

**Trabalho integrado**
- [Jornada do checkout](arquitetura/jornada-checkout.md), com o roteiro de três minutos
- [Context map](arquitetura/context-map.md)
- [ADR-001](arquitetura/ADR-001.md): separar Estoque e Pagamento de Pedido
- [ADR-002](arquitetura/ADR-002.md): publicar `OrderConfirmed` por outbox
- [Gateway, mesh e BFF](arquitetura/gateway-mesh-bff.md)
- [Contrato HTTP](contratos/openapi.yaml) e [contrato de eventos](contratos/asyncapi.yaml)
- Evidências das falhas: [1](evidencias/cenario-falha-01.md), [2](evidencias/cenario-falha-02.md), [3](evidencias/cenario-falha-03.md), [4](evidencias/cenario-falha-04.md) e [5](evidencias/cenario-falha-05.md)
- [Validação no Windows](evidencias/validacao-windows.md), com capturas dos testes

**Laboratórios**
- [Lab 1: limites](arquitetura/lab1-analise.md)
- [Lab 2: comunicação e contratos](arquitetura/lab2-comunicacao.md)
- [Lab 3: política de resiliência](arquitetura/lab3-resiliencia.md)

## Reproduzir as falhas

Requer Node.js 24, a versão em que foi testado. Não há nada para instalar. Dentro de `prototipo-ou-simulacao/`:

```bash
npm test
```

Para rodar uma falha por vez, use `npm run cenario:1` até `npm run cenario:5`. Cada cenário mostra as medidas e deve terminar em `RESULTADO: todas as verificações passaram`. Os tempos variam a cada execução.

## Validar os contratos

Requer Node.js 24. Dentro de `contratos/`:

```bash
npm install
npm test
```

O teste confere a sintaxe, a compatibilidade e se as respostas e os eventos da simulação seguem os contratos.

O AsyncAPI CLI coleta dados anônimos de uso. Para desligar: `npx asyncapi config analytics --disable`.

## Escopo mínimo do trabalho integrado

| Exigência | Onde está |
|---|---|
| Duas ou três capacidades com autoridade de dados | Pedido, Estoque e Pagamento, na [jornada](arquitetura/jornada-checkout.md#quem-manda-em-cada-dado) |
| Uma interação síncrona e uma assíncrona | Reserva por HTTP e evento `OrderConfirmed` |
| OpenAPI e AsyncAPI válidos | [contratos/](contratos/) |
| Operação idempotente com resposta perdida | [Cenário 1](evidencias/cenario-falha-01.md) |
| Degradação ou indisponibilidade demonstrada | Cenários [2](evidencias/cenario-falha-02.md) a [5](evidencias/cenario-falha-05.md) |
| Posição sobre gateway, mesh e BFF | [Documento próprio](arquitetura/gateway-mesh-bff.md) |
| Dois ADRs e README | [001](arquitetura/ADR-001.md), [002](arquitetura/ADR-002.md) e este arquivo |

## O que ficou de fora

- **Só no papel:** cancelamento, prazos de 30 min e 24 h, cotação e cobrança do frete, cadastro de clientes, gateway e BFF.
- **Simulado:** broker em memória, autenticação sem validação real e preços em uma lista fixa. Só Pedido usa banco, um SQLite local.
- **Não testado:** queda dos demais serviços, carga e várias instâncias.

## Uso de IA

Usamos inteligência artificial no desenvolvimento do código e no trabalho operacional. O pensamento, as decisões e a arquitetura ficaram sob responsabilidade humana, da dupla.
