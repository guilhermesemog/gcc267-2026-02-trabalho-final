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

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.
