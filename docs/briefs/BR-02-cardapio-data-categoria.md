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

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início: branch `work/br-02-cardapio-data-categoria`, worktree `/tmp/opencode/ru-digital-br-02`, base `feat/requisitos-ru-digital` (bbac767, com BR-01 e BR-03 integrados). Worktree limpo no início.
- TDD: testes novos escritos antes da implementação e vistos falhando (7/7 no arquivo unitário: `cadastrarPrato`/`criarCardapio`/`derivarCategoriaComensal` inexistentes); implementação mínima até o verde. SERVICOS externos simulados por carteira local, turnos locais e `vi.spyOn` em `cobrarPedido`/`reservarPorcao`.
- Arquivos alterados: `src/types/ru.ts`, `src/server/contexts/pedido.ts`, `server.ts`, `src/api/client.ts`, `src/components/CardapioPedidoView.tsx`, `docs/adr/0012-cardapio-data-categoria.md` (registro), `README.md`, este brief; novos: `src/server/__tests__/cardapio-categoria.test.ts` (7 testes), `src/server/__tests__/postgres-cardapio.test.ts` (3 testes), `e2e/z-cardapio.spec.ts` (2 testes), `docs/explicacoes/d9-cardapio-e-preco-por-categoria.md`. Arquivos preexistentes de teste não foram alterados.
- Implementação: tabelas `pratos`, `cardapios`, `cardapio_itens`, `precos` no banco do Pedido (equivalentes em memória); seed idempotente (`ON CONFLICT DO NOTHING`) com preço 11,50 nas três categorias para hoje (almoço/jantar), preservando o fluxo feliz. `GET /api/pedido/cardapio?data=&refeicao=` filtra; endpoints administrativos `GET/POST /api/pedido/cardapio/pratos` e `POST /api/pedido/cardapio/montar` com RBAC `gestao`. Categoria derivada de `vinculo` por `derivarCategoriaComensal` (case-insensitive, sem acentos) no Pedido; valor calculado lá e enviado ao Pagamento, que segue sem conhecer categorias. Recusa antes de criar comanda/reservar/cobrar com `PRECO_NAO_CADASTRADO` (422), `ITEM_FORA_DO_CARDAPIO` (409) e `ITEM_INDISPONIVEL` (409). Contratos legados de refeições foram espelhados no novo modelo; assinatura `publicarEvento(input, client?)`, BR-01, BR-03, auth e regras de idempotência/ledger/reserva/retirada intactos.
- Decisões operacionais (sem redecidir a ADR): para não alterar a SAGA (fora da lista de caminhos permitidos), a rota HTTP informa `vinculo`, `data` e `refeicao` ao contexto Pedido por `executarComContextoPedido` (`AsyncLocalStorage` em `pedido.ts`), derivando a data/refeição do `turnoId` quando ausentes. O vínculo usado é o da sessão (`authUser.vinculo`), igual ao da carteira no seed. Preço é por cardápio/categoria, não por prato, conforme `precos(cardapio_id, categoria, valor)`.
- Validação executada no worktree: `npm run lint` (OK); `npm test` — 16 arquivos, 71 passaram / 12 ignorados (baseline: 64/9; +7 novos); `npm run test:pg` com as três `DATABASE_URL_*` — 6 arquivos, 12 passaram (baseline: 9; +3 novos); `npm run test:e2e` na porta 3100 — 7/7 passaram (5 preexistentes + 2 novos); `npm run build` — OK. Nenhum container pré-existente foi alterado.
- Limitações/pendências: o preço é compartilhado entre os pratos do mesmo cardápio (contrato da ADR-012); o arquivo E2E novo é nomeado `z-cardapio.spec.ts` para rodar depois de `sistema.spec.ts` e não reivindicar a senha de primeiro acesso do gestor; a UI não ganhou tela própria de montagem de cardápio (fora do escopo: `App.tsx` e `GestaoSagaView.tsx` não são caminhos permitidos), tendo sido mantidos os endpoints legados de gestão e a exibição do preço por categoria derivada do vínculo. Chamadas diretas à SAGA fora da rota HTTP usam o fallback legado (aluno/cardápio do dia).
- Revisão e integração (orquestrador, 28/11/2026): diff conferido com os limites do brief (sem `docs/agentes/`, auth, ADRs 0000-0011, `package.json`, lockfile); mecanismo `AsyncLocalStorage` e recusa sem efeito colateral revisados no código; suíte reproduzida no worktree — `npm run lint` OK, `npm test` 71/12 skip, `npm run test:pg` 12/12, `npm run test:e2e` 7/7, `npm run build` OK. Commit do operário `48652a5` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`0c3ce2a`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana do PR #1; `Concluída` só após essa revisão.
