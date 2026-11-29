# ADR-019 — Biblioteca de resiliência (opossum)

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

O checklist da spec reduzida pede circuit breaker, retry e timeout com **biblioteca pronta** no
BFF e no Núcleo→Pagamento. A implementação atual (ADR-011) é própria, testada e sem dependência
nova.

## Opções consideradas

1. Adicionar `opossum` (leve, focado em circuit breaker) e usá-lo nos dois pontos obrigatórios.
2. Manter o módulo interno e alegar equivalência.
3. Adotar uma biblioteca maior (Resilience4j/Fastify plugins), mais peso e curva de explicação.

## Decisão

Adotar a opção 1. `opossum` passa a proteger as chamadas HTTP do Núcleo ao Pagamento (extração
ADR-018) e as consultas do BFF aos serviços. Timeout e retry com backoff permanecem explícitos e
registrados no ADR; o correlation-id continua propagado nos logs JSON e na degradação do BFF.
O módulo interno pode ficar como fallback para testes e para o modo sem URLs de serviço.

## Consequências

- Nova dependência de produção, justificada por requisito explícito do checklist.
- Os estados do circuito passam a ser observáveis pela biblioteca; os testes existentes de
  degradação são adaptados, não removidos.
- Nenhuma telemetria paga ou serviço externo é introduzido.

## Registro de implementação (BR-11 — 28/11/2026)

- Dependência instalada: `opossum@10.0.0` (`package.json`). A biblioteca não publica tipos, por isso
  `src/server/clients/opossum.d.ts` declara apenas a API utilizada; nenhuma outra dependência foi
  adicionada.
- `criarCircuitoPagamentoHttp` embrulha o action em `opossum` com `timeout` explícito,
  `volumeThreshold: 5`, `errorThresholdPercentage: 99` (abre quando 100% das últimas cinco chamadas
  falham, pois a biblioteca compara com `>`), `resetTimeout: 30 s` e janelas de 10 s. O adapter
  expõe `closed/open/half-open` e estatísticas; rejeições em circuito aberto são mapeadas para
  `CircuitOpenError`, preservando o estado `AGUARDANDO` da SAGA.
- A cobrança usa `circuitoPagamentoHttp` e o estorno usa `circuitoEstornoHttp` (circuito próprio,
  para que a compensação não seja bloqueada pelo circuito da cobrança). Retry com backoff e
  `withTimeout` continuam explícitos na SAGA; o circuito interno do ADR-011 segue como fallback
  sem `PAGAMENTO_URL`.
- Testes: `src/server/__tests__/pagamento-opossum.test.ts` (fechado → aberto → meio-aberto →
  fechado, fail-fast sem executar a ação, timeout contado como falha) e
  `src/server/__tests__/pagamento-http.test.ts` (timeout/retry/circuit breaker na SAGA via HTTP).

## Registro de implementação (BR-13 — 28/11/2026)

- `src/server/readmodel/bff.ts` consulta o Pagamento (GET do perfil) e o Preparo (GET da fila)
  por circuitos `opossum` próprios do BFF (`circuitoBffPagamento`/`circuitoBffPreparo`,
  construídos pelos adaptadores dos clientes). Timeout e retry (2 tentativas, backoff curto)
  permanecem explícitos; o `correlation-id` do contexto viaja no cabeçalho `X-Correlation-Id`
  e é gravado nos logs JSON `bff.circuito.*` e `bff.degradado`.
- Sem `PAGAMENTO_URL`/`PREPARO_URL`, o BFF mantém o fallback em processo (flag de
  indisponibilidade + circuito interno do Pagamento; sem consulta HTTP ao Preparo). Com as URLs,
  qualquer falha — inclusive circuito aberto — vira `degradado: true` com aviso e 200, nunca 500.
  Nenhuma regra de domínio/SAGA/cardápio/carteira/auth foi alterada; nenhuma dependência nova.
- Testes: `src/server/__tests__/bff-opossum.test.ts` (fechado → aberto → meio-aberto → fechado
  nos circuitos do BFF, fail-fast sem nova chamada HTTP, endpoint `/bff/meus-pedidos` com 200 e
  aviso quando Pagamento e Preparo falham, correlation-id nos cabeçalhos e nos logs).
