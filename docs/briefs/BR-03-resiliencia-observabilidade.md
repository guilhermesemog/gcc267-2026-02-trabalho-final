# BR-03 — Resiliência e observabilidade

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-03 — Resiliência e observabilidade (D7)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada em 28/11/2026, com BR-01 já integrada; não integrar na `main` do upstream nesta rodada
WORKTREES: um worktree exclusivo, criado pelo orquestração conforme BR-00, após a integração de BR-01
REFERÊNCIAS NECESSÁRIAS: especificação §§ 5.3, 8 (RNF-03/04/05), 10, D7; `docs/adr/0011-resiliencia-observabilidade.md`; `server.ts`; `src/server/db/pools.ts`; `src/server/readmodel/readModel.ts`; `docker-compose.yml`

CONTEXTO: existe apenas `/api/health`, sem `/health/live` e `/health/ready`; não há circuit breaker, retry com backoff, timeouts explícitos nem logs estruturados. O `correlationId` hoje é dado persistido e exibido na UI, mas não aparece em logs. A falha de Pagamento é simulada por flag em memória/BD (`pagamento_config`). O read model/BFF ainda não degrada quando uma dependência falha. ADR-009 trata sessão/HMR — a referência antiga a "ADR-009" neste brief estava incorreta.

OBJETIVO: implementar timeouts e retry idempotente nas chamadas entre contextos, circuit breaker nas chamadas ao Pagamento, health checks separados, logs JSON com `service`, `level`, `correlationId` e `orderId`, e rastreio ponta a ponta (Jaeger all-in-one no Compose, spans via OTLP/HTTP com `fetch`, sem SDK). O BFF deve responder degradado em vez de 500.

PODE ALTERAR: `server.ts`, `src/server/db/`, `src/server/contexts/`, `src/server/saga/`, `src/server/readmodel/`, `src/server/__tests__/`, `e2e/`, `docker-compose.yml`, `.env.example`, `docs/adr/0011-resiliencia-observabilidade.md`, `docs/caos/roteiro.md`, `docs/explicacoes/d7-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0010; regras de negócio já testadas (idempotência, ledger, reserva, retirada); dependências sem ADR aprovado (não adicionar SDK OpenTelemetry nesta tarefa).

DECISÕES APROVADAS: ADR-011 (versão leve, sem novas dependências); SAGA orquestrada; chamadas síncronas internas no monólito; persistência dupla PostgreSQL/memória; premissas de timeout 2 s, 3 tentativas com backoff+jitter, circuit breaker 5 falhas/30 s registradas no ADR para validação.
DEPENDÊNCIAS: BR-01 (eventos e broker para rastreio) deve estar integrada; conflito de `server.ts` e contextos com BR-02 — executar em série. ADR-011 aprovado antes da implementação.

CRITÉRIOS DE ACEITE:
- `/health/live` e `/health/ready` respondem por contexto; `/api/health` permanece compatível.
- Com Pagamento indisponível (endpoint de simulação), a saga compensa e o BFF responde com aviso de degradação, sem 500.
- Logs JSON incluem `service`, `level`, `correlationId` e `orderId` em todas as requisições/eventos novos; um trace cobre uma saga completa no Jaeger via OTLP/HTTP manual.
- Teste automatizado de circuit breaker (fechado → aberto → meio-aberto) e retry com idempotência.
- `npm test`, `npm run test:pg`, `npm run test:e2e` permanecem verdes.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && docker compose up --build`; executar `docs/caos/roteiro.md`. `test:pg` requer as três `DATABASE_URL_*`. Serviços externos simulados.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-03-resiliencia-observabilidade`, worktree `/tmp/opencode/ru-digital-br-03`, criada da base aprovada `feat/requisitos-ru-digital` (ae79214, com BR-01 integrado).
- TDD: testes novos escritos antes da implementação e vistos vermelhos (módulos/helpers ausentes); implementação mínima até o verde. Nenhuma dependência adicionada (`package.json` intacto); `npm install` gerou `package-lock.json` que foi removido do worktree.
- Arquivos alterados/adicionados:
  - `server.ts` (middleware de observabilidade, `/health/live`, `/health/ready`, rotas BFF degradadas; `/api/health` inalterado no contrato).
  - `src/server/db/resiliencia.ts` (novo: `withTimeout`, `retry` com backoff+jitter, `CircuitBreaker` 5 falhas/30 s/1 sonda) e `src/server/db/observabilidade.ts` (novo: logs JSON com `service/level/correlationId/orderId`, `AsyncLocalStorage`, spans OTLP/HTTP via `fetch`).
  - `src/server/db/pools.ts` (compositores de resposta vivo/pronto por contexto), `src/server/readmodel/readModel.ts` (log de eventos de domínio), `src/server/readmodel/bff.ts` (novo: leitura com degradação), `src/server/saga/fazerPedidoSaga.ts` (circuito do Pagamento, timeout+retry idempotente, spans e correlação).
  - Testes novos: `src/server/__tests__/{resiliencia,observabilidade,health,bff-degradado,saga-resiliencia,tracing}.test.ts`; `e2e/sistema.spec.ts` (health + BFF degradado via API).
  - `docker-compose.yml` (Jaeger all-in-one 1.60, OTLP 4318/UI 16686, `TRACING_ENABLED`/endpoint no `web`), `.env.example`, `README.md`, `docs/caos/roteiro.md` (novo).
- Comandos e resultados (28/11/2026):
  - `npm run lint` — OK (`tsc --noEmit` sem erros).
  - `npm test` — 15 arquivos, 64 testes passaram; 5 arquivos/9 testes PostgreSQL seguem ignorados sem `DATABASE_URL_*` (suíte anterior: 43 passaram).
  - `npm run test:pg` com as três `DATABASE_URL_*` — 9/9 passaram.
  - `npm run test:e2e` — 5/5 passaram, inclusive o novo teste de health checks e BFF degradado; suíte anterior permaneceu verde.
  - `docker compose up --build` — validado com override temporário FORA do worktree (`/tmp/opencode/br03-compose-override.yml`, nomes/portas/volumes isolados) para não tocar nos PostgreSQL pré-existentes: build da imagem e subida dos 6 serviços OK; override e containers temporários removidos ao final.
  - Roteiro (`docs/caos/roteiro.md`) executado: `/health/live` 200, `/health/ready` 200 (após simulação, 503 com apenas `pagamento` degradado), `/api/health` compatível; saga com Pagamento indisponível compensou; BFF respondeu 200 com `degradado: true` e `aviso`; circuito abriu após 5 falhas e suprimiu a 6ª chamada; logs JSON com os quatro campos obrigatórios; trace `397f2ec…` no Jaeger contém `http POST /api/saga/fazer-pedido` → `saga.fazer-pedido` → `pagamento.cobrarPedido` com o mesmo `traceId` e `correlation.id = SAGA-0104`.
- Decisões tomadas (dentro do ADR-011): o retry é aplicado apenas à cobrança (chave de idempotência estável por execução da SAGA) e a leituras do BFF; falhas de negócio (saldo insuficiente) não são retentadas nem contabilizadas no circuito; o circuito conta uma falha por chamada lógica (após esgotar o retry); spans são enviados em lote best-effort por `fetch`, sem SDK.
- Limitações/pendências: limiares de 2 s/5 falhas/30 s seguem o ADR e não foram calibrados com carga real; com `TRACING_ENABLED=true`, se o coletor estiver fora o envio é silenciosamente descartado (nenhum retry de telemetria); nenhuma alteração de regras de idempotência/ledger/reserva/retirada; BR-01 intacto e nenhum broker exigido nos testes unitários.
- Revisão e integração (orquestrador, 28/11/2026): diff conferido com os limites do brief (sem `docs/agentes/`, ADRs, `package.json`, lockfile; nenhuma dependência nova); suíte reproduzida no worktree — `npm run lint` OK, `npm test` 64/9 skip, `npm run test:pg` 9/9, `npm run test:e2e` 5/5, `docker compose config -q` OK. Commit do operário `b5c6a53` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`db29d33`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana do PR #1; `Concluída` só após essa revisão.
