# BR-00m — Criação do worktree do BR-08 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a criação do worktree e da branch exclusivos do BR-08 (fechamento do D8), após a integração e limpeza do BR-07.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `1c69677` (BR-07 integrado e publicado); `main` = `b87cc9d`; nenhuma branch `work/*` |
| `git worktree list` | apenas o worktree principal |
| `docker ps` | três PostgreSQL pré-existentes em 5433/5434/5435; temporários de validação removidos |
| brief anterior | BR-00l confirmou worktree do BR-07 limpo antes da remoção |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos da equipe | **preservar**; operário lê as diretrizes por caminho absoluto no repo principal |
| Postgres pré-existentes | processos externos, com estado acumulado | **preservar**; validação SQL em bancos limpos e isolados |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (1c69677) |

Critérios de ambiente limpo: nenhum arquivo rastreado modificado na base, nenhuma branch `work/br-08-*` ocupada, caminho destino inexistente.

## 3. Passos exatos de criação

1. `git worktree add -b work/br-08-cicd-cobertura /tmp/opencode/ru-digital-br-08 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-08 status --short --branch` → limpo.
3. `git -C /tmp/opencode/ru-digital-br-08 rev-parse --abbrev-ref HEAD` → `work/br-08-cicd-cobertura`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um** brief (BR-08) e as diretrizes portáteis.
5. BR-08 altera CI, `package.json`, `vitest.config.ts`, README e testes; nenhum outro worktree pode ser criado em paralelo.

## 4. Limpeza futura

A remoção exige brief primário próprio, com reinventário e verificação de sujeira. Nunca usar `--force` ou `-D` sem confirmação explícita.

## 5. Status

Aprovada para criação imediata do worktree do BR-08.
