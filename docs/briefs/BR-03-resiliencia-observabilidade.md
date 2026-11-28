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

STATUS: Aprovado — aguardando início (após integração de BR-01)
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.
