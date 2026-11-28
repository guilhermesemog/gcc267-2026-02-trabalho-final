# BR-00q — Criação do worktree do BR-10 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a criação do worktree e da branch exclusivos do BR-10 (contratos mínimos da spec reduzida).

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `6760f8b` (BR-09 integrado e publicado); `main` = `b87cc9d`; nenhuma branch `work/*` |
| `git worktree list` | apenas o worktree principal |
| `docker ps` | três PostgreSQL pré-existentes em 5433/5434/5435; nenhum temporário remanescente |
| brief anterior | BR-00p confirmou worktree do BR-09 limpo antes da remoção |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos da equipe | **preservar**; operário lê diretrizes por caminho absoluto no repo principal |
| Postgres pré-existentes | processos externos usados por `test:pg` | **preservar**; validação SQL em bancos limpos isolados |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (6760f8b) |

Critérios de ambiente limpo: nenhum arquivo rastreado modificado na base, nenhuma branch `work/br-10-*` ocupada, caminho destino inexistente.

## 3. Passos exatos de criação

1. `git worktree add -b work/br-10-contratos-minimos /tmp/opencode/ru-digital-br-10 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-10 status --short --branch` → limpo.
3. `git -C /tmp/opencode/ru-digital-br-10 rev-parse --abbrev-ref HEAD` → `work/br-10-contratos-minimos`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um** brief (BR-10) e as diretrizes portáteis.
5. BR-10 altera rotas, config de gateway, contratos e README; nenhum outro worktree pode rodar em paralelo.

## 4. Limpeza futura

A remoção exige brief primário próprio, com reinventário e verificação de sujeira. Nunca usar `--force` ou `-D` sem confirmação explícita.

## 5. Status

Aprovada para criação imediata do worktree do BR-10.
