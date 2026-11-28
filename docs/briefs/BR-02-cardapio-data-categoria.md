# BR-02 — Cardápio por data/refeição e preço por categoria

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-02 — Cardápio (RF-01 a RF-04)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `main` — somente após aprovação e integração das alterações pendentes atuais
WORKTREES: um worktree exclusivo, criado pelo orquestrador
REFERÊNCIAS NECESSÁRIAS: especificação §§ 4.1, 7.1, 9; `src/server/contexts/pedido.ts`; `src/types/ru.ts`; `server.ts`; `src/components/CardapioPedidoView.tsx`; `src/server/contexts/preparo.ts` (turnos já têm data/refeição)

CONTEXTO: hoje `refeicoes` tem um único `preco`, sem vínculo com data/refeição, e a comanda é montada só com `itens`. Já existem `turnos` com `data`, `refeicao`, `inicio`, `fim` e capacidade, e a SAGA aceita `turnoId` opcional. O seed atual serve de cardápio implícito do dia.

OBJETIVO: modelar pratos, cardápio de uma data/refeição (almoço ou jantar) e preços por categoria de comensal (aluno, servidor, visitante), com consulta do cardápio do dia e validação de preço na SAGA sem acesso cruzado a tabelas.

PODE ALTERAR: `src/server/contexts/pedido.ts`, `src/types/ru.ts`, `server.ts`, `src/api/client.ts`, `src/components/CardapioPedidoView.tsx`, `src/server/__tests__/`, `e2e/`, `docs/adr/` (ADR para preço por categoria), `docs/explicacoes/dN-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: contextos Pagamento e Preparo além do necessário para contrato de preço/turno; `docs/agentes/`; regras de idempotência/ledger já testadas.

DECISÕES APROVADAS: fronteira de Cardápio permanece no contexto Pedido por enquanto (monólito modular); preço é calculado no Pedido e enviado ao Pagamento, que continua sem conhecer categorias.
DEPENDÊNCIAS: nenhuma técnica de BR-01, mas conflito de arquivos compartilhados — executar em série; é necessário um ADR antes de alterar o modelo de preço.

CRITÉRIOS DE ACEITE:
- Operador cadastra pratos (nome, descrição, tipo), monta cardápio para data+refeição e define preço por categoria; endpoints administrativos com RBAC.
- `GET /api/pedido/cardapio?data=&refeicao=` devolve apenas itens do cardápio da data/refeição.
- Pedido de servidor/visitante cobra preço diferente do aluno; item fora da data ou indisponível é recusado sem cobrança.
- Testes unitários, SQL e E2E continuam verdes; seed idempotente preserva o fluxo feliz atual.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e`.

STATUS: Pendente
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências).Usar `Implementada — aguardando revisão/integração` até revisão/merge.
