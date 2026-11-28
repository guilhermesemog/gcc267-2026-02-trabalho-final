# BR-00b — Limpeza do worktree/branch do BR-01 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-01 **após** a integração. Nenhuma remoção é feita sem este brief.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital [ahead 4]`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `406b4a5` (merge do BR-01); `work/br-01-mensageria-outbox` = `8ae2aa2`; `main` = `b87cc9d` |
| `git worktree list` | principal em `feat/requisitos-ru-digital`; `/tmp/opencode/ru-digital-br-01` em `work/br-01-mensageria-outbox` |
| `git -C /tmp/opencode/ru-digital-br-01 status --short --branch` | `## work/br-01-mensageria-outbox` — limpo (commit `8ae2aa2`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar**; não são do BR-01, nunca remover |
| `node_modules/` no worktree | ignorado, instalado para validar o BR-01 | **preservar**; é ignorado pelo Git, não impede remoção |
| Worktree do BR-01 | limpo; todo o trabalho está no commit `8ae2aa2` e integrado em `406b4a5` | **pode remover** |
| Branch `work/br-01-mensageria-outbox` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar novamente: `git -C /tmp/opencode/ru-digital-br-01 status --short --branch` (deve estar limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-01-mensageria-outbox`.
3. `git worktree remove /tmp/opencode/ru-digital-br-01` — **sem `--force`**.
4. `git branch -d work/br-01-mensageria-outbox` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar o estado final.

Se aparecer qualquer alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca descartar trabalho com `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. Após a limpeza, o brief primário de criação do BR-03 (BR-00c) autoriza o próximo worktree.
