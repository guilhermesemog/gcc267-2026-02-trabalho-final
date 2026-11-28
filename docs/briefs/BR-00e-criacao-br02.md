# BR-00e — Criação do worktree do BR-02 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a criação do worktree e da branch exclusivos do BR-02 (cardápio por data/refeição e preço por categoria), após a integração e limpeza do BR-03.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `c75a145` (BR-01 e BR-03 integrados); `main` = `b87cc9d`; branches `work/br-01-*` e `work/br-03-*` removidas; nenhuma `work/br-02-*` |
| `git worktree list` | apenas o worktree principal, em `feat/requisitos-ru-digital` |
| `docker ps` | três PostgreSQL em 5433/5434/5435; nenhum RabbitMQ/Jaeger persistente do worktree de validação |
| brief anterior | BR-00d confirmou worktree do BR-03 limpo antes da remoção |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` não rastreado | arquivos da equipe | **preservar**; operário lê as diretrizes por caminho absoluto no repo principal |
| Postgres pré-existentes | processos externos usados por `test:pg` | **preservar**; não parar nem alterar portas |
| Worktree principal | limpo, exceto `docs/agentes/` | base aprovada: `feat/requisitos-ru-digital` (`c75a145`) |

Critérios de ambiente limpo: nenhum arquivo rastreado modificado na base, nenhuma branch `work/br-02-*` ocupada, caminho destino inexistente.

## 3. Passos exatos de criação

1. `git worktree add -b work/br-02-cardapio-data-categoria /tmp/opencode/ru-digital-br-02 feat/requisitos-ru-digital`
2. `git -C /tmp/opencode/ru-digital-br-02 status --short --branch` → limpo.
3. `git -C /tmp/opencode/ru-digital-br-02 rev-parse --abbrev-ref HEAD` → `work/br-02-cardapio-data-categoria`.
4. Entregar ao operário: repositório, branch-base aprovada, worktree exclusivo, caminho de **um** brief (BR-02) e as diretrizes portáteis.
5. BR-02 altera `server.ts`, `pedido.ts`, `src/types/ru.ts`, UI e README; nenhum outro worktree pode ser criado em paralelo.

## 4. Limpeza futura

A remoção exige brief primário próprio, com reinventário e verificação de sujeira. Nunca usar `--force` ou `-D` sem confirmação explícita.

## 5. Status

Aprovada para criação imediata do worktree do BR-02.
