# BR-00o — Criação do worktree do BR-09 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a criação do worktree e da branch exclusivos do BR-09 (alinhamento documental ao escopo reduzido), primeira tarefa do novo plano.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital [ahead 2]`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `601a3ca` (spec reduzida + ADRs 017-019 + briefs BR-09..14); `main` = `b87cc9d`; nenhuma branch `work/*` |
| `git worktree list` | apenas o worktree principal |
| `docker ps` | três PostgreSQL pré-existentes em 5433/5434/5435; nenhum container temporário remanescente |
| worktrees anteriores | BR-00 a BR-00n confirmaram limpeza de todas as tarefas da rodada anterior |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos da equipe, não rastreados | **preservar**; operário lê as diretrizes por caminho absoluto no repo principal |
| Postgres pré-existentes | processos externos usados por `test:pg` | **preservar**; não parar nem reconfigurar |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (601a3ca) |

Critérios de ambiente limpo: nenhum arquivo rastreado modificado na base, nenhuma branch `work/br-09-*` ocupada, caminho destino inexistente.

## 3. Passos exatos de criação

1. `git worktree add -b work/br-09-escopo-docs /tmp/opencode/ru-digital-br-09 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-09 status --short --branch` → limpo.
3. `git -C /tmp/opencode/ru-digital-br-09 rev-parse --abbrev-ref HEAD` → `work/br-09-escopo-docs`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um** brief (BR-09) e as diretrizes portáteis.
5. BR-09 é somente documentação; a próxima tarefa (BR-10) altera rotas e não pode rodar em paralelo.

## 4. Limpeza futura

A remoção exige brief primário próprio, com reinventário e verificação de sujeira. Nunca usar `--force` ou `-D` sem confirmação explícita.

## 5. Status

Aprovada para criação imediata do worktree do BR-09.
