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

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- 28/11/2026 — início. Branch `work/br-08-cicd-cobertura`, worktree `/tmp/opencode/ru-digital-br-08`, criada da base aprovada `feat/requisitos-ru-digital` (645241d). Worktree limpo no início; diretrizes operárias e ADR-016 lidos antes de editar.
- 28/11/2026 — implementação. Arquivos alterados: `.github/workflows/ci.yml` (etapa de cobertura com artefato, job `segredos` com gitleaks via Action oficial, job `sonar` condicional a `SONAR_TOKEN`/`SONAR_ORGANIZATION` com aviso e skip), `package.json` (`test:coverage` + única devDependency nova `@vitest/coverage-v8@^3.2.7`), `vitest.config.ts` (provider v8, relatórios text/html/lcov, gate de 70% em linhas/funções/branches/statements por glob nos domínios), `README.md` (`docker compose up --build`, override de portas, health checks, perfis, roteiro do caos, cobertura, badge da CI já presente), `docs/adr/0016-qualidade-ci-e-deploy.md` (registro), `docs/explicacoes/d8-entrega-e-operacao.md` (atualização D8), mais `src/server/__tests__/cobertura-adaptadores-pg.test.ts` (novo, 10 testes dos adaptadores PostgreSQL com pool simulado — nenhuma rede/credencial real). `bun.lock` **não** foi regenerado (bun indisponível no ambiente; o lock já estava desatualizado em relação a outras dependências e a CI usa `npm install`); nenhum `.env`, token ou credencial versionado; nenhuma dependência além da aprovada.
- 28/11/2026 — TDD: gate configurado primeiro, medição inicial abaixo da meta (`contexts` 45,61% de linhas, 69,56% funções, 65,39% branches); testes adicionais escritos até o gate ficar verde. Meta mantida em 70% — nunca rebaixada.
- 28/11/2026 — validação completa no worktree, cadeia `npm run lint && npm test && npm run test:coverage && npm run test:pg && npm run test:e2e && npm run build && git diff --check`: **exit 0**. `lint` limpo; `npm test` 108 aprovados/15 ignorados (suítes PostgreSQL; 22 arquivos aprovados, 8 ignorados); `test:pg` 15/15 aprovados em três PostgreSQL limpos e isolados nas portas 15433/15434/15435, com URLs exportadas apenas para esse comando e containers temporários removidos ao final — os pré-existentes em 5433/5434/5435 não foram alterados; `test:e2e` 10/10 aprovados na porta isolada 3100; `build` concluído (Vite 6.4.6); `git diff --check` limpo.
- Cobertura final (`npm run test:coverage`, relatório em `coverage/`): `contexts` 79,84% linhas/statements, 72,82% branches, 95,65% funções; `saga` 91,95% linhas/statements, 79,06% branches, 100% funções; total 82,79% linhas — todos os globs acima de 70% nas quatro métricas.
- Observações/pendências: job SonarCloud permanece opcional (sem secrets, aviso e skip); a chave de projeto padrão segue a convenção `owner_repo` e deve ser confirmada quando a conta/projeto SonarCloud for criado por decisão humana. `GITLEAKS_LICENSE` é referenciado apenas como GitHub Secret opcional (organizações/privado, conforme ADR-016); a Action não foi executada localmente por ausência de binário/credencial — será executada na CI. Deploy externo fica pendente de decisão humana de conta/provedor.
- Revisão e integração (orquestrador, 28/11/2026): diff conferido com os limites aprovados (sem `docs/agentes/`, ADRs 0000-0015, lógica de domínio alterada ou segredos versionados; única dependência nova `@vitest/coverage-v8`); CI revisada (gitleaks e job Sonar condicional a secrets); cadeia reproduzida no worktree — `npm run lint` OK, `npm test` 108/15 skip, `npm run test:coverage` 82,79% total (contextos 79,84% / saga 91,95% linhas, gate de 70% atendido), `npm run test:pg` 15/15 em PostgreSQL limpos, `npm run test:e2e` 10/10, `npm run build` OK, `git diff --check` OK. Commit do operário `9588dbb` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`acacf9d`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana do PR #1.
