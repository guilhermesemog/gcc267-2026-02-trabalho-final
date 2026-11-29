# BR-00n — Limpeza do worktree/branch do BR-08 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-08 após a integração. Nenhuma remoção é feita sem este brief.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `acacf9d` (merge do BR-08); `work/br-08-cicd-cobertura` = `9588dbb`; `main` = `b87cc9d` |
| `git worktree list` | principal em `feat/requisitos-ru-digital`; `/tmp/opencode/ru-digital-br-08` em `work/br-08-cicd-cobertura` |
| `docker ps` | apenas os containers pré-existentes; PostgreSQL temporários de validação removidos |
| `git -C /tmp/opencode/ru-digital-br-08 status --short --branch` | `## work/br-08-cicd-cobertura` — limpo (commit `9588dbb`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar**; não pertence ao BR-08 |
| `node_modules/` e `coverage/` no worktree | ignorados | **preservar**; não impedem remoção |
| Worktree do BR-08 | limpo; trabalho integralmente em `9588dbb`, integrado em `acacf9d` | **pode remover** |
| Branch `work/br-08-cicd-cobertura` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar novamente: `git -C /tmp/opencode/ru-digital-br-08 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-08-cicd-cobertura`.
3. `git worktree remove /tmp/opencode/ru-digital-br-08` — **sem `--force`**.
4. `git branch -d work/br-08-cicd-cobertura` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar o estado final.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. Com isso, todos os worktrees da rodada aprovada foram integrados e limpos.
