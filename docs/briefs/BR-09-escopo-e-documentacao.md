# BR-09 — Alinhamento documental ao escopo reduzido (D1/D2)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-09 — Documentação da spec reduzida
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` (459550f) — aprovada; não integrar na `main` do upstream
WORKTREE: a criar pelo orquestrador conforme brief primário BR-00o
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` (Seções 1, 7, 8 e 10); `docs/visao-produto.md`; `docs/adr/0000-registro-de-decisoes.md`; `docs/progresso.md`

CONTEXTO: a spec reduzida é agora a fonte de verdade. O código entregue permanece, mas a documentação ainda descreve o escopo ampliado (carteira, categorias, notificação, cobertura, deploy externo etc.). Os ADRs existentes vão de 0000 a 0016; os novos serão 0017+ (sem renumerar).

OBJETIVO: alinhar visão do produto, índice de ADRs e registro de progresso ao escopo reduzido, sem alterar código.

PODE ALTERAR: `docs/visao-produto.md`, `docs/adr/0000-registro-de-decisoes.md`, `docs/progresso.md`, `docs/equipe.md`, e o registro deste brief.
NÃO ALTERAR: código-fonte, `docs/agentes/`, ADRs 0001-0016, `docs/escopo-reduzido-oficial.md`.

DECISÕES APROVADAS: A nova spec substitui a ampliada para fins de escopo; código existente fica; nenhum item fora do checklist será prometido na documentação.
DEPENDÊNCIAS: nenhuma; primeira tarefa do novo plano.

CRITÉRIOS DE ACEITE:
- `docs/visao-produto.md` descreve problema, público e transação da Seção 1 da nova spec, sem funcionalidades fora de escopo.
- Índice de ADRs lista 0000-0016 e inclui um mapa simples entre os ADRs esperados pelo enunciado (D1-D6) e os ADRs reais, mais os previstos 0017-0019.
- `docs/progresso.md` registra a nova fonte de verdade, a tabela de lacunas do checklist e o plano N1-N6 (BR-09 a BR-14).
- Nenhuma alteração de código; `npm run lint && npm test` permanecem verdes.

VALIDAÇÃO: `npm run lint && npm test && git diff --check`.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-09-escopo-docs`, worktree `/tmp/opencode/ru-digital-br-09`, base `feat/requisitos-ru-digital` (`e4f829d`). Brief único lido; diretrizes portáteis lidas no repositório principal; fontes consultadas: Seções 1, 7, 8 e 10 de `docs/escopo-reduzido-oficial.md` e os documentos permitidos. Nenhum outro brief, persona ou especificação ampliada consultado para decidir escopo.
- Arquivos alterados: `docs/visao-produto.md` (reescrito com problema, público, transação/compensação da Seção 1 e lista explícita de fora de escopo); `docs/adr/0000-registro-de-decisoes.md` (índice 0000-0019 mantido + mapa simples ADRs esperados D1-D7 × reais + previstos 0017-0019 e suas tarefas); `docs/progresso.md` (Seção 0 com nova fonte de verdade, tabela de lacunas do checklist da Seção 8 e plano N1-N6/BR-09 a BR-14; seções históricas marcadas como tal e itens fora de escopo sinalizados); este brief (status e registro). `docs/equipe.md` não precisou de alteração.
- Não alterados: código-fonte, `docs/agentes/`, ADRs 0001-0016, `docs/escopo-reduzido-oficial.md`, manifests/dependências. Nenhuma funcionalidade adicionada.
- Validação no worktree: `npm run lint` ✅ (`tsc --noEmit`); `npm test` ✅ (22 arquivos, 108 testes passaram; 8 arquivos/15 testes SQL ignorados sem `DATABASE_URL_*`); `git diff --check` ✅. Observação de ambiente: o worktree não tinha `node_modules`; as dependências já declaradas no `package.json` foram instaladas localmente a partir do cache npm (`npm install --offline --no-package-lock`), sem tocar no repositório principal nem alterar manifests.
- Decisões aplicadas (já aprovadas): spec reduzida é a fonte de verdade; código existente permanece; ADRs novos são 0017-0019, sem renumeração; fila BR-09..BR-14 inalterada.
- Pendências: BR-10 a BR-13 (contratos, extrações e opossum) e BR-14 (vídeo/README) seguem na fila. `Concluída` depende da revisão humana do PR #1.
- Revisão e integração (orquestrador, 28/11/2026): diff limitado à documentação permitida, sem código, ADRs 0001-0016 ou `docs/agentes/` alterados; suíte reproduzida no worktree (`npm run lint` OK, `npm test` 108/15 skip, `git diff --check` OK). Commit do operário `95f77b8` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`fdf1249`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana.
