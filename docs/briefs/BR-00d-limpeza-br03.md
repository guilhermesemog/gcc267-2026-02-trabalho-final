# BR-00d — Limpeza do worktree/branch do BR-03 (brief primário)

Data: 28/11/2026

Finalidade: autorizar e registrar a remoção do worktree e da branch exclusivos do BR-03 após a integração. Nenhuma remoção é feita sem este brief.

## 1. Inventário prévio

| Comando | Resultado |
|---|---|
| `git status --short --branch` (repo principal) | `## feat/requisitos-ru-digital...fork/feat/requisitos-ru-digital [ahead 8]`; `?? docs/agentes/` |
| `git branch -avv` | `feat/requisitos-ru-digital` = `db29d33` (merge do BR-03); `work/br-03-resiliencia-observabilidade` = `b5c6a53`; `main` = `b87cc9d` |
| `git worktree list` | principal em `feat/requisitos-ru-digital`; `/tmp/opencode/ru-digital-br-03` em `work/br-03-resiliencia-observabilidade` |
| `git -C /tmp/opencode/ru-digital-br-03 status --short --branch` | `## work/br-03-resiliencia-observabilidade` — limpo (commit `b5c6a53`) |

## 2. Detecção de sujeira e encaminhamento

| Item | Natureza | Encaminhamento |
|---|---|---|
| `docs/agentes/` no repo principal | arquivos da equipe, não rastreados | **preservar**; não pertence ao BR-03 |
| `node_modules/` no worktree | ignorado, instalado para validar | **preservar**; não impede remoção |
| Worktree do BR-03 | limpo; trabalho integralmente em `b5c6a53`, integrado em `db29d33` | **pode remover** |
| Branch `work/br-03-resiliencia-observabilidade` | integrada por merge `--no-ff` | **pode remover** com `-d` |

## 3. Passos exatos de remoção

1. Confirmar novamente: `git -C /tmp/opencode/ru-digital-br-03 status --short --branch` (limpo).
2. Confirmar integração: `git branch --merged feat/requisitos-ru-digital` deve listar `work/br-03-resiliencia-observabilidade`.
3. `git worktree remove /tmp/opencode/ru-digital-br-03` — **sem `--force`**.
4. `git branch -d work/br-03-resiliencia-observabilidade` — **sem `-D`**.
5. `git worktree list` e `git branch -avv` para confirmar o estado final.

Se houver alteração não commitada ou arquivo de outro owner, parar, preservar e pedir decisão; nunca usar `--force` sem confirmação explícita.

## 4. Status

Aprovada para execução imediata. O próximo worktree (BR-02) exige brief primário de criação próprio.
