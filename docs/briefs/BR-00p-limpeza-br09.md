# BR-00p — Limpeza do worktree/branch do BR-09 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-09 após a integração.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `fdf1249` (merge do BR-09); `work/br-09-escopo-docs` = `95f77b8`; `main` = `b87cc9d` |
| `git worktree list` | principal + `/tmp/opencode/ru-digital-br-09` |
| `git -C /tmp/opencode/ru-digital-br-09 status --short --branch` | `## work/br-09-escopo-docs` — limpo (commit `95f77b8`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar** |
| `node_modules/` no worktree | ignorado, instalado para validar | **preservar**; não impede remoção |
| Worktree do BR-09 | limpo, integrado em `fdf1249` | **pode remover** |
| Branch `work/br-09-escopo-docs` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar: `git -C /tmp/opencode/ru-digital-br-09 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-09-escopo-docs`.
3. `git worktree remove /tmp/opencode/ru-digital-br-09` — **sem `--force`**.
4. `git branch -d work/br-09-escopo-docs` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. O próximo worktree (BR-10) exige brief primário próprio.
