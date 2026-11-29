# BR-00f — Limpeza do worktree/branch do BR-02 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-02 após a integração. Nenhuma remoção é feita sem este brief.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital [ahead 12]`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `0c3ce2a` (merge do BR-02); `work/br-02-cardapio-data-categoria` = `48652a5`; `main` = `b87cc9d` |
| `git worktree list` | principal em `feat/requisitos-ru-digital`; `/tmp/opencode/ru-digital-br-02` em `work/br-02-cardapio-data-categoria` |
| `git -C /tmp/opencode/ru-digital-br-02 status --short --branch` | `## work/br-02-cardapio-data-categoria` — limpo (commit `48652a5`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar**; não pertence ao BR-02 |
| `node_modules/` no worktree | ignorado, instalado para validar | **preservar**; não impede remoção |
| Worktree do BR-02 | limpo; trabalho integralmente em `48652a5`, integrado em `0c3ce2a` | **pode remover** |
| Branch `work/br-02-cardapio-data-categoria` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar novamente: `git -C /tmp/opencode/ru-digital-br-02 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-02-cardapio-data-categoria`.
3. `git worktree remove /tmp/opencode/ru-digital-br-02` — **sem `--force`**.
4. `git branch -d work/br-02-cardapio-data-categoria` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar o estado final.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. Com isso, a rodada aprovada BR-01 → BR-03 → BR-02 encerra com todos os worktrees limpos.
