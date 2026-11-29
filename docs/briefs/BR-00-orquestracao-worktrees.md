# BR-00 — Orquestração de worktrees (brief primário)

Data: 28/11/2026

Finalidade: registrar o inventário prévio, a detecção de sujeira e os passos exatos de criação e
limpeza de worktrees/branches das tarefas BR-01, BR-03 e BR-02. Nenhum worktree ou branch é
provisionado ou removido sem este brief.

## 1. Inventário prévio (coletado antes de qualquer criação)

| Comando | Resultado resumido |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `main` = `b87cc9d` (`origin/main`); `feat/requisitos-ru-digital` = `5ea69ef` (também em `fork/`); nenhuma branch `work/*` |
| `git worktree list` | somente o worktree principal `/home/joaopbrites/…/gcc267-2026-02-trabalho-final` em `feat/requisitos-ru-digital` |
| `git ls-files \| grep -E '(lock\|package.json)'` | `bun.lock` e `package.json` versionados; CI usa `npm install` (`.github/workflows/ci.yml`) |
| `docker ps` | `ru-postgres-pedido`, `ru-postgres-pagamento`, `ru-postgres-preparo` saudáveis; `tastyigniter-db-1` é serviço externo ao repositório |
| `npm run lint && npm test` | ✅; 40 passaram, 7 SQL skipados |
| `npm run test:pg` com as três `DATABASE_URL_*` | ✅ 7 passaram (sem as variáveis, os 7 testes são skipados) |

## 2. Detecção de sujeira e encaminhamento

| Item encontrado | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos fornecidos pela equipe (persona, diretrizes, especificação) | **preservar**; nunca adicionar, mover, stashar ou remover; não é copiado para worktree novo — o operário lê por caminho absoluto |
| `dist/`, `node_modules/`, `test-results/`, `playwright-report/`, `.env` | ignorados, gerados por build/Docker/Playwright | **preservar**; sem ação; não são sujeira de worktree |
| Três PostgreSQL + `tastyigniter-db-1` | processos externos | **preservar**; não parar contêineres; não são alterações de Git |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (`5ea69ef`), conforme decisão do usuário em 28/11/2026 |

Critérios de ambiente limpo para criar: nenhum arquivo rastreado modificado na base, nenhuma
branch `work/*` ocupada, nenhum worktree apontando para o caminho destino.

## 3. Passos exatos de criação — BR-01

1. `git worktree add -b work/br-01-mensageria-outbox /tmp/opencode/ru-digital-br-01 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-01 status --short --branch` → deve estar limpo.
3. `git -C /tmp/opencode/ru-digital-br-01 rev-parse --abbrev-ref HEAD` → `work/br-01-mensageria-outbox`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um**
   brief e as diretrizes portáteis do operário.
5. Não criar outro worktree enquanto BR-01 não for integrado: BR-01, BR-03 e BR-02 compartilham
   `server.ts`, contextos e README; a execução é estritamente seriada.

## 4. Passos exatos de limpeza (após integração de cada tarefa)

A limpeza exige **brief primário próprio**, criado no momento da integração:

1. Reinventariar `git status`, `git branch -avv` e `git worktree list`.
2. Confirmar que o worktree está limpo (sem alterações não commitadas, sem arquivos de outro owner)
   e que a branch da tarefa foi integrada em `feat/requisitos-ru-digital`.
3. `git worktree remove /tmp/opencode/ru-digital-br-01` — **sem `--force`**.
4. `git branch -d work/br-01-mensageria-outbox` — **sem `-D`**.
5. Se houver sujeira, preservar e pedir decisão; nunca descartar trabalho por limpeza ad-hoc.

## 5. Status

Aprovada para a criação do worktree de BR-01. A remoção de worktrees/branches fica pendente de
brief primário de limpeza após a integração.
