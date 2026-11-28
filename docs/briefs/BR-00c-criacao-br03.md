# BR-00c — Criação do worktree do BR-03 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a criação do worktree e da branch exclusivos do BR-03 (resiliência e observabilidade), após a integração e limpeza do BR-01.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital [ahead 5]`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `fa94513` (BR-01 integrado); `main` = `b87cc9d`; `work/br-01-mensageria-outbox` removida; nenhuma branch `work/br-03-*` |
| `git worktree list` | apenas o worktree principal, em `feat/requisitos-ru-digital` |
| `docker ps` | três PostgreSQL em 5433/5434/5435; nenhum RabbitMQ/Jaeger rodando fora do stack de validação temporário (já removido) |
| `git -C … status` do worktree removido | limpo antes da remoção (BR-00b) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos da equipe | **preservar**; o operário lê as diretrizes por caminho absoluto no repo principal |
| Postgres pré-existentes | processos externos, usados por `test:pg` | **preservar**; não parar nem alterar portas |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (`fa94513`) |

Critérios de ambiente limpo: nenhum arquivo rastreado modificado na base, nenhuma branch `work/br-03-*` ocupada, caminho destino inexistente.

## 3. Passos exatos de criação

1. `git worktree add -b work/br-03-resiliencia-observabilidade /tmp/opencode/ru-digital-br-03 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-03 status --short --branch` → limpo.
3. `git -C /tmp/opencode/ru-digital-br-03 rev-parse --abbrev-ref HEAD` → `work/br-03-resiliencia-observabilidade`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um** brief (BR-03) e as diretrizes portáteis.
5. Não criar worktree do BR-02 enquanto BR-03 não for integrado: ambos alteram `server.ts`, contextos e README.

## 4. Limpeza futura

A remoção deste worktree exige brief primário próprio, com reinventário e verificação de sujeira, conforme BR-00b. Nunca usar `--force` ou `-D` sem confirmação explícita.

## 5. Status

Aprovada para criação imediata do worktree do BR-03.
