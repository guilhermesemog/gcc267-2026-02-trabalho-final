# BR-08 — CI/CD, cobertura, gitleaks e README reproduzível (D8)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-08 — Fechamento do D8 (qualidade, segredos e operação)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` (1c69677) — aprovada em 28/11/2026; commits publicados no fork; não integrar na `main` do upstream
WORKTREES: um worktree exclusivo, criado pelo orquestrador conforme o brief primário BR-00m
REFERÊNCIAS NECESSÁRIAS: `docs/agentes/Especificação de Requisitos — RU Digital.md` §§ 0, 10, 11 (D8), 14 e RNF-06/08; `docs/adr/0016-qualidade-ci-e-deploy.md`; `.github/workflows/ci.yml`; `package.json`; `vitest.config.ts`; `README.md`

CONTEXTO: a CI já roda lint, unit, SQL (3 Postgres), build e E2E. Faltam cobertura com meta de 70% nas regras de domínio, varredura de segredos, job SonarCloud condicional a secrets e README reproduzível. ADR-016 aprovou as ferramentas e veda segredos versionados.

OBJETIVO: fechar o D8 com gate de cobertura auditável, varredura de segredos, job Sonar opcional por secret e documentação que permita subir e operar o sistema do zero.

PODE ALTERAR: `.github/workflows/`, `package.json`, `bun.lock` (se regenerado), `vitest.config.ts`, `src/server/__tests__/` (apenas testes adicionais de cobertura), `README.md`, `docs/adr/0016-qualidade-ci-e-deploy.md` (registro), `docs/explicacoes/d8-*.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0015; lógica de domínio/SAGA/cardápio/carteira/mensageria/resiliência/perfis já testada; dependências além de `@vitest/coverage-v8`; segredos em arquivos versionados.

DECISÕES APROVADAS: ADR-016 — `SONAR_TOKEN`/`SONAR_ORGANIZATION` apenas como GitHub Secrets com job ignorado (aviso) quando ausentes; `@vitest/coverage-v8` como devDependency com script `test:coverage` e meta de 70% em `src/server/contexts/**` e `src/server/saga/**`; gitleaks via GitHub Action oficial; README reproduzível com Compose/override/health checks/roteiro do caos; deploy externo pendente de decisão humana.
DEPENDÊNCIAS: BR-01, BR-03, BR-02, BR-05, BR-06 e BR-07 integrados na base.

CRITÉRIOS DE ACEITE:
- `npm run test:coverage` gera relatório e atinge ≥70% de cobertura nas regras de domínio (`src/server/contexts/**` e `src/server/saga/**`); se abaixo, testes adicionais são escritos — a meta nunca é rebaixada.
- CI roda lint, unit, cobertura, SQL (3 Postgres), build, E2E e gitleaks; job SonarCloud usa secrets e é ignorado com aviso quando ausente; nenhum segredo aparece no repositório.
- `docker compose up --build` documentado no README, incluindo override de portas, health checks, rotas por perfil e roteiro do caos (`docs/caos/roteiro.md`).
- Badge da CI presente no README; nenhuma suíte existente removida ou enfraquecida.
- `npm run lint && npm test && npm run test:coverage && npm run test:pg && npm run test:e2e && npm run build` verdes; `test:pg` em PostgreSQL limpos e isolados.

VALIDAÇÃO: cadeia completa acima no worktree; `git diff --check`; conferir que nenhum arquivo `.env` ou token foi versionado. Serviços externos simulados; sem credenciais reais.

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.
