# BR-13 — Circuit breaker com opossum no BFF (D7)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-13 — Biblioteca de resiliência nas consultas do BFF
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09 a BR-12 integrados
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 6 e 8; `docs/adr/0019-biblioteca-resiliencia.md`; `src/server/readmodel/bff.ts`; `src/server/clients/`; `src/server/__tests__/bff-degradado.test.ts`

CONTEXTO: ADR-019 aprovou `opossum` no BFF e no Núcleo→Pagamento; o Núcleo já usa a biblioteca em BR-11. Faltam as consultas do BFF aos serviços Pagamento e Preparo, hoje protegidas apenas pelo módulo interno.

OBJETIVO: aplicar a biblioteca aprovada nas chamadas do BFF e garantir degradação sem 500 quando um serviço cai.

PODE ALTERAR: `src/server/readmodel/bff.ts`, `src/server/clients/`, `src/server/__tests__/`, `package.json` (apenas se `opossum` ainda não estiver presente), `docs/adr/0019-*` (registro), `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0018; lógica de domínio/SAGA/cardápio/carteira; dependências além de `opossum`.

DECISÕES APROVADAS: ADR-019 — `opossum` com timeout/retry explícitos e correlation-id preservado; BFF degradado com aviso, nunca 500.
DEPENDÊNCIAS: BR-11 e BR-12 integrados.

CRITÉRIOS DE ACEITE:
- Consultas do BFF a Pagamento/Preparo usam circuit breaker da biblioteca com estados observáveis em teste.
- Com Pagamento fora, `/bff/meus-pedidos` responde 200 com aviso de degradação; sem erro 500.
- Correlation-id continua presente nos logs JSON das chamadas e dos eventos.
- Testes novos cobrem aberto → meio-aberto → fechado; suítes existentes permanecem verdes.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build`.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO: preencher ao iniciar e ao terminar; usar `Implementada — aguardando revisão/integração` até revisão/merge.

- Início (28/11/2026): branch `work/br-13-opossum-bff`, worktree `/tmp/opencode/ru-digital-br-13`, base `feat/requisitos-ru-digital` (a4fb949). Investigação de `src/server/readmodel/bff.ts`, `src/server/clients/` e `src/server/__tests__/bff-degradado.test.ts` antes das edições.
- TDD (28/11/2026): escrito `src/server/__tests__/bff-opossum.test.ts` primeiro, com quatro cenários falhando (`resetCircuitosBff` inexistente); ajustes de tempo/rejeição após evidência de que o `opossum` contabiliza `fires` também nas chamadas rejeitadas.
- Arquivos alterados: `src/server/readmodel/bff.ts` (circuitos BFF próprios via adaptadores existentes, consultas HTTP Pagamento/Preparo com timeout/retry/correlation-id, avisos de degradação e fallback em processo), `src/server/__tests__/bff-opossum.test.ts` (novo), `docs/adr/0019-biblioteca-resiliencia.md` (registro BR-13), `README.md` (nota de resiliência) e este brief.
- Decisões: `opossum@10` já declarado (BR-11) — nenhuma dependência nova e `package.json` inalterado. Circuitos `circuitoBffPagamento`/`circuitoBffPreparo` próprios, com opções padrão do ADR-019 (volumeThreshold 5, errorThresholdPercentage 99, resetTimeout 30 s, timeout 2 s). Injeção opcional `CircuitosBff` apenas para observabilidade em teste. Sem URLs, comportamento anterior preservado; nenhuma regra de domínio/SAGA/cardápio/carteira/auth alterada. Nenhum commit, merge ou push.
- Testes/comandos (28/11/2026, todos verdes): `npm run lint` (tsc --noEmit); `npm test` (28 arquivos, 133 testes aprovados, 10 arquivos/19 testes ignorados); `npm run test:pg` (10 arquivos, 19 testes aprovados) com bancos limpos isolados em containers temporários nas portas 15433/15434/15435 e URLs exportadas apenas nesse comando; `npm run test:e2e` (13 testes aprovados, porta 3100); `npm run build` (Vite, 1602 módulos). Os três containers temporários foram removidos; os pré-existentes em 5433/5434/5435 não foram tocados.
- Evidências de aceite: circuito fechado → aberto → meio-aberto → fechado observável nos circuitos do BFF com fail-fast sem nova chamada HTTP; `/bff/meus-pedidos` responde 200 com `degradado: true` e avisos de Pagamento/Preparo; correlation-id presente nos logs JSON (`bff.circuito.*`, `bff.degradado`) e no cabeçalho `X-Correlation-Id` das chamadas; logs de eventos seguem cobertos pela suíte existente `observabilidade.test.ts`.
- Limitações/pendências: o BFF passa a fazer um GET de perfil/fila por consulta quando as URLs estão configuradas (custo extra aceito pelo padrão D7). `Concluída` depende da revisão humana do PR #1.
- Revisão e integração (orquestrador, 28/11/2026): diff limitado ao BFF, ADR-019, README e teste novo, sem dependência nova nem mudança de domínio; suíte reproduzida — `npm run lint` OK, `npm test` 133/19 skip, `npm run test:pg` 19/19 em PostgreSQL limpos, `npm run test:e2e` 13/13, `npm run build` OK. Commit do operário `c0ddf73` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`3e78e8b`), sem conflitos.
