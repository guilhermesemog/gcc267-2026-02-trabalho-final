# BR-00r — Limpeza do worktree/branch do BR-10 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-10 após a integração.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `166c625` (merge do BR-10); `work/br-10-contratos-minimos` = `3d498cc`; `main` = `b87cc9d` |
| `git worktree list` | principal + `/tmp/opencode/ru-digital-br-10` |
| `git -C /tmp/opencode/ru-digital-br-10 status --short --branch` | `## work/br-10-contratos-minimos` — limpo (commit `3d498cc`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar** |
| `node_modules/` no worktree | ignorado, instalado para validar | **preservar**; não impede remoção |
| Worktree do BR-10 | limpo, integrado em `166c625` | **pode remover** |
| Branch `work/br-10-contratos-minimos` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar: `git -C /tmp/opencode/ru-digital-br-10 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-10-contratos-minimos`.
3. `git worktree remove /tmp/opencode/ru-digital-br-10` — **sem `--force`**.
4. `git branch -d work/br-10-contratos-minimos` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. O próximo worktree (BR-11) exige brief primário próprio.
