# Validação no Windows

Execução dos testes do [README](../README.md) por Carlos Eduardo em 29/12/2026, no Windows 11 com Node.js 24.21.0.

| Comando | Resultado | Captura |
|---|---|---|
| `npm run unidade` | 19 de 19 testes passaram | [print](logs-ou-capturas/windows/01-testes-unidade.png) |
| `npm run cenario:1` | Passou | [print](logs-ou-capturas/windows/02-cenario-1.png) |
| `npm run cenario:2` | Passou | [print](logs-ou-capturas/windows/03-cenario-2.png) |
| `npm run cenario:3` | Passou | [print](logs-ou-capturas/windows/04-cenario-3.png) |
| `npm run cenario:4` | Passou | [print](logs-ou-capturas/windows/05-cenario-4.png) |
| `npm run cenario:5` | Passou após a correção abaixo | [print](logs-ou-capturas/windows/06-cenario-5.png) |
| `npm test` em `contratos/` | Passou | [print](logs-ou-capturas/windows/07-contratos.png) |
| `npm test` em `prototipo-ou-simulacao/` | Passou após a correção abaixo | [print](logs-ou-capturas/windows/08-npm-test-completo.png) |

Nas saídas longas, a captura mostra o trecho final, com o resultado.

## Correção no cenário 5

Na primeira execução, três verificações do cenário 5 falharam. No Windows, um processo que se encerra com `SIGKILL` sai com código 1 e sem nome de sinal, e o teste exigia o nome. Os dados de pedido, evento e cobrança estavam corretos.

O teste passou a aceitar o código 1 somente no Windows. No Linux, a exigência do `SIGKILL` continua.
