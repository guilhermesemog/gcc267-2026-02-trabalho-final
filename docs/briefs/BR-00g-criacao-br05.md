# BR-00g — Criação do worktree do BR-05 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a criação do worktree e da branch exclusivos do BR-05 (recuperação da SAGA e seis cenários forçados), após a publicação dos commits da rodada anterior.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `4887e11`, alinhada ao `fork/` após `git push`; `main` = `b87cc9d`; nenhuma branch `work/*` |
| `git worktree list` | apenas o worktree principal, em `feat/requisitos-ru-digital` |
| `docker ps` | três PostgreSQL em 5433/5434/5435; nenhum container de worktree de validação remanescente |
| briefs anteriores | BR-00b, BR-00d e BR-00f confirmaram worktrees limpos antes das remoções |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos da equipe | **preservar**; operário lê as diretrizes por caminho absoluto no repo principal |
| Postgres pré-existentes | processos externos usados por `test:pg` | **preservar**; não parar nem alterar portas |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (4887e11) |

Critérios de ambiente limpo: nenhum arquivo rastreado modificado na base, nenhuma branch `work/br-05-*` ocupada, caminho destino inexistente.

## 3. Passos exatos de criação

1. `git worktree add -b work/br-05-saga-recuperacao /tmp/opencode/ru-digital-br-05 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-05 status --short --branch` → limpo.
3. `git -C /tmp/opencode/ru-digital-br-05 rev-parse --abbrev-ref HEAD` → `work/br-05-saga-recuperacao`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um** brief (BR-05) e as diretrizes portáteis.
5. BR-05 altera `server.ts`, saga, `pedido.ts` e testes; nenhum outro worktree pode ser criado em paralelo.

## 4. Limpeza futura

A remoção exige brief primário próprio, com reinventário e verificação de sujeira. Nunca usar `--force` ou `-D` sem confirmação explícita.

## 5. Status

Aprovada para criação imediata do worktree do BR-05.
