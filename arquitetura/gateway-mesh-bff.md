# Gateway, mesh e BFF

> Decisões aceitas pela dupla em 29/12/2026. **[H]** hipótese nossa. Nenhum dos três foi implementado na simulação.

| Peça | Posição | Onde fica |
|---|---|---|
| **Gateway** | Adotar | Na entrada, entre a internet e os serviços |
| **BFF móvel** | Adotar só para o app | Atrás do gateway, à frente de Pedido, Catálogo e Entrega |
| **Service mesh** | Não adotar agora | Ficaria entre os serviços internos |

```mermaid
flowchart LR
    APP["App móvel"] --> GW["Gateway"]
    WEB["Navegador"] --> GW
    GW --> BFF["BFF móvel"]
    GW --> CAT["Catálogo"]
    GW --> PED["Pedido"]
    GW --> ENT["Entrega"]
    BFF --> PED
    BFF --> CAT
    BFF --> ENT
    PED --> EST["Estoque"]
    PED --> PAG["Pagamento"]
```

Estoque e Pagamento não são expostos pelo gateway.

## Gateway: adotar

- **Requisito:** aplicar em um só lugar as regras comuns de entrada.
- **Faz:** TLS, validação do token, limite por cliente (`429`) e roteamento.
- **Não faz:** regra de negócio, composição de telas ou **retry**.
- **Trade-off:** mais um salto de rede e um ponto crítico a manter disponível.
- **Risco residual:** virar um lugar de regras de negócio. Pedido continua verificando se o comprador é dono do pedido.
- **Evidência esperada:** um cliente acima do limite recebe `429` sem que a requisição chegue a Pedido.

## BFF móvel: adotar só para o app

- **Requisito:** montar a tela de pedido com uma única chamada em rede móvel.
- **Faz:** junta pedido, oferta e previsão de entrega, e omite a parte que falhar.
- **Não faz:** decidir preço, estado ou estoque. Também não guarda dados próprios.
- **Trade-off:** mais um serviço, que muda junto com o app.
- **Alternativa rejeitada:** o app chamar cada serviço, o que multiplica as chamadas e o acopla aos limites internos.
- **Risco residual:** uma falha parcial parecer informação completa. A tela deve indicar o que está indisponível.
- **Evidência esperada:** com Entrega fora do ar, a tela mostra o pedido e "prazo a confirmar".

A web chama os serviços direto pelo gateway, até ter uma necessidade própria de composição [H].

## Service mesh: não adotar agora

- **O que ofereceria:** criptografia entre serviços, controle de tráfego e métricas uniformes, sem mudar o código.
- **Por que não:** são seis serviços e poucas chamadas síncronas internas. O custo de operar a malha seria maior que o ganho.
- **O que fazemos no lugar:** prazos, retry e breaker na aplicação, onde se sabe o que é seguro repetir.
- **Trade-off:** cada serviço precisa aplicar a política de forma consistente, e a criptografia interna tem de ser resolvida por outro meio.
- **Risco residual:** serviços em linguagens diferentes podem divergir na política.
- **Quando rever:** mais de 15 serviços [H], várias linguagens ou exigência de identidade mútua entre todos os serviços.

Se a malha for adotada, seus retries devem começar desligados. A malha não sabe se repetir um pagamento é seguro.

## Quem é responsável pelo quê

| Tema | Gateway | BFF | Aplicação | Mesh |
|---|---|---|---|---|
| Validar o token | Sim | Repassa | Confere o dono do dado | Não se aplica |
| Limitar requisições | Sim | Não | Limita chamadas simultâneas | Não adotado |
| Retry | **Zero** | **Zero** | **Único responsável** | Não adotado |
| Compor telas | Não | Sim | Não | Não se aplica |
| Regra de negócio | Não | Não | Sim | Não se aplica |
