# BR-00t — Limpeza do worktree/branch do BR-11 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-11 após a integração.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `eea365a` (merge do BR-11); `work/br-11-extrair-pagamento` = `25e4b1d`; `main` = `b87cc9d` |
| `git worktree list` | principal + `/tmp/opencode/ru-digital-br-11` |
| `git -C /tmp/opencode/ru-digital-br-11 status --short --branch` | `## work/br-11-extrair-pagamento` — limpo (commit `25e4b1d`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar** |
| `node_modules/`, `coverage/` no worktree | ignorados | **preservar**; não impedem remoção |
| Worktree do BR-11 | limpo, integrado em `eea365a` | **pode remover** |
| Branch `work/br-11-extrair-pagamento` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar: `git -C /tmp/opencode/ru-digital-br-11 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-11-extrair-pagamento`.
3. `git worktree remove /tmp/opencode/ru-digital-br-11` — **sem `--force`**.
4. `git branch -d work/br-11-extrair-pagamento` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. O próximo worktree (BR-12) exige brief primário próprio.
