# BR-00v — Limpeza do worktree/branch do BR-12 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-12 após a integração.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `6c6a6d3` (merge do BR-12); `work/br-12-extrair-preparo` = `3946fcf`; `main` = `b87cc9d` |
| `git worktree list` | principal + `/tmp/opencode/ru-digital-br-12` |
| `git -C /tmp/opencode/ru-digital-br-12 status --short --branch` | `## work/br-12-extrair-preparo` — limpo (commit `3946fcf`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar** |
| `node_modules/`, `coverage/` no worktree | ignorados | **preservar**; não impedem remoção |
| Worktree do BR-12 | limpo, integrado em `6c6a6d3` | **pode remover** |
| Branch `work/br-12-extrair-preparo` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar: `git -C /tmp/opencode/ru-digital-br-12 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-12-extrair-preparo`.
3. `git worktree remove /tmp/opencode/ru-digital-br-12` — **sem `--force`**.
4. `git branch -d work/br-12-extrair-preparo` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. O próximo worktree (BR-13) exige brief primário próprio.
