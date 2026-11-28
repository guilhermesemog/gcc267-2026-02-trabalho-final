# BR-02 — Cardápio por data/refeição e preço por categoria

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-02 — Cardápio (RF-01 a RF-04)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada em 28/11/2026, com BR-01 e BR-03 já integrados; não integrar na `main` do upstream nesta rodada
WORKTREES: um worktree exclusivo, criado pelo orquestrador conforme o brief primário BR-00, após a integração de BR-01 e BR-03
REFERÊNCIAS NECESSÁRIAS: especificação §§ 4.1, 7.1, 9; `docs/adr/0012-cardapio-data-categoria.md`; `src/server/contexts/pedido.ts`; `src/types/ru.ts`; `server.ts`; `src/components/CardapioPedidoView.tsx`; `src/server/contexts/preparo.ts` (turnos já têm data/refeição)

CONTEXTO: hoje `refeicoes` tem um único `preco`, sem vínculo com data/refeição, e a comanda é montada só com `itens`. Já existem `turnos` com `data`, `refeicao`, `inicio`, `fim` e capacidade, e a SAGA aceita `turnoId` opcional. O seed atual serve de cardápio implícito do dia. `RoleUsuario` não tem `servidor`/`visitante`, mas o campo `vinculo` já permite derivar a categoria. ADR-012 aprovou o modelo e a regra.

OBJETIVO: modelar pratos, cardápio de uma data/refeição (almoço ou jantar) e preços por categoria de comensal (aluno, servidor, visitante), com consulta do cardápio do dia e validação de preço na SAGA sem acesso cruzado a tabelas.

PODE ALTERAR: `src/server/contexts/pedido.ts`, `src/types/ru.ts`, `server.ts`, `src/api/client.ts`, `src/components/CardapioPedidoView.tsx`, `src/server/__tests__/`, `e2e/`, `docs/adr/0012-cardapio-data-categoria.md` (registro), `docs/explicacoes/dN-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: `src/server/auth/` e a UI de login (categoria é derivada do `vinculo`, conforme ADR-012); contextos Pagamento e Preparo além do necessário para o contrato de preço/turno; `docs/agentes/`; regras de idempotência/ledger já testadas; ADRs 0000-0011.

DECISÕES APROVADAS: fronteira de Cardápio permanece no contexto Pedido por enquanto (monólito modular); preço é calculado no Pedido e enviado ao Pagamento, que continua sem conhecer categorias; ADR-012 — `pratos`, `cardapios`, `cardapio_itens`, `precos(cardapio_id, categoria, valor)`; categoria derivada de `vinculo` ("Discente" → ALUNO, "Docente"/"Técnico" → SERVIDOR, demais → VISITANTE); sem preço para a categoria, recusar antes de reservar/cobrar com `PRECO_NAO_CADASTRADO`; seed idempotente preserva o fluxo feliz.
DEPENDÊNCIAS: BR-01 e BR-03 integradas (conflito de `server.ts`, contextos e README) — executar em série. ADR-012 aprovado antes da implementação.

CRITÉRIOS DE ACEITE:
- Operador cadastra pratos (nome, descrição, tipo), monta cardápio para data+refeição e define preço por categoria; endpoints administrativos com RBAC `gestao`.
- `GET /api/pedido/cardapio?data=&refeicao=` devolve apenas itens do cardápio da data/refeição.
- Pedido de servidor/visitante cobra preço diferente do aluno, com categoria derivada do `vinculo` conforme ADR-012.
- Item fora da data ou indisponível, ou categoria sem preço cadastrado, é recusado sem cobrança e sem reserva.
- Testes unitários, SQL e E2E continuam verdes; seed idempotente preserva o fluxo feliz atual.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e`. Para `test:pg`, exportar as três `DATABASE_URL_*`. Serviços externos simulados.

STATUS: Aprovado — aguardando início (após integração de BR-01 e BR-03)
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.
