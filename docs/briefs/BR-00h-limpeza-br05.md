# BR-00h — Limpeza do worktree/branch do BR-05 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-05 após a integração. Nenhuma remoção é feita sem este brief.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `fbd647c` (merge do BR-05); `work/br-05-saga-recuperacao` = `f66301b`; `main` = `b87cc9d` |
| `git worktree list` | principal em `feat/requisitos-ru-digital`; `/tmp/opencode/ru-digital-br-05` em `work/br-05-saga-recuperacao` |
| `git -C /tmp/opencode/ru-digital-br-05 status --short --branch` | `## work/br-05-saga-recuperacao` — limpo (commit `f66301b`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar**; não pertence ao BR-05 |
| `node_modules/` no worktree | ignorado, instalado para validar | **preservar**; não impede remoção |
| Worktree do BR-05 | limpo; trabalho integralmente em `f66301b`, integrado em `fbd647c` | **pode remover** |
| Branch `work/br-05-saga-recuperacao` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar novamente: `git -C /tmp/opencode/ru-digital-br-05 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-05-saga-recuperacao`.
3. `git worktree remove /tmp/opencode/ru-digital-br-05` — **sem `--force`**.
4. `git branch -d work/br-05-saga-recuperacao` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar o estado final.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. A criação do worktree do D3 exige brief primário próprio.
