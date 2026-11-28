# BR-00z — Limpeza do worktree/branch do BR-14 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-14 após a integração.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `c84b6c0` (merge do BR-14); `work/br-14-roteiro-video` = `1b589dc`; `main` = `b87cc9d` |
| `git worktree list` | principal + `/tmp/opencode/ru-digital-br-14` |
| `git -C /tmp/opencode/ru-digital-br-14 status --short --branch` | `## work/br-14-roteiro-video` — limpo (commit `1b589dc`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar** |
| `node_modules/` no worktree | ignorado | **preservar**; não impede remoção |
| Worktree do BR-14 | limpo, integrado em `c84b6c0` | **pode remover** |
| Branch `work/br-14-roteiro-video` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar: `git -C /tmp/opencode/ru-digital-br-14 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-14-roteiro-video`.
3. `git worktree remove /tmp/opencode/ru-digital-br-14` — **sem `--force`**.
4. `git branch -d work/br-14-roteiro-video` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. Com isso, todos os briefs BR-09 a BR-14 do escopo reduzido foram integrados e limpos.
