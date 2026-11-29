# BR-05 — SAGA retomável e seis cenários de falha forçados (D5)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-05 — Recuperação da SAGA de fazer pedido (D5)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` (4887e11) — aprovada em 28/11/2026; commits já publicados no fork; não integrar na `main` do upstream
WORKTREES: um worktree exclusivo, criado pelo orquestrador conforme o brief primário BR-00g
REFERÊNCIAS NECESSÁRIAS: `docs/agentes/Especificação de Requisitos — RU Digital.md` §§ 5.4, 7.1, 10, D5; `docs/adr/0013-recuperacao-saga.md`; ADR-005, ADR-010, ADR-011; `src/server/saga/fazerPedidoSaga.ts`; `src/server/__tests__/saga*.test.ts`; `src/types/ru.ts`; `server.ts`

CONTEXTO: `saga.execucoes`/`saga.etapas` são apenas auditoria; não existe `saga_pedido`, passo persistido nem retomada após reinício (ADR-005). A SAGA já compensa os quatro fluxos principais e reexecuta operações idempotentes por `pedidoId`/`paymentAttemptId` (ADRs 006/010/011). Os testes atuais cobram caminho feliz, sem vagas, saldo insuficiente, pagamento indisponível, falha de preparo, circuit breaker e duplicidade de eventos — mas **não** há um teste explicitamente mapeado para cada um dos seis cenários do §5.4, nem teste de retomada.

OBJETIVO: persistir a máquina de estados da SAGA em `saga_pedido`, retomar execuções não terminais no bootstrap e sob demanda, e prover um teste automatizado forçado para cada um dos seis cenários de falha da especificação, sem duplicar cobrança, reserva ou eventos.

PODE ALTERAR: `src/server/saga/`, `src/server/contexts/pedido.ts` (DDL de `saga_pedido`), `server.ts` (bootstrap e endpoint `/api/saga/retomar`), `src/types/ru.ts`, `src/server/__tests__/`, `e2e/`, `docs/adr/0013-recuperacao-saga.md` (registro), `docs/explicacoes/d5-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0012; `src/server/auth/`; regras já testadas de idempotência/ledger/reserva/retirada/cardápio; BR-01 (RabbitMQ/outbox), BR-02 (cardápio) e BR-03 (resiliência); dependências sem ADR aprovado.

DECISÕES APROVADAS: SAGA orquestrada no Pedido (ADR-005); idempotência de cobrança e ledger (ADR-006); outbox/*at-least-once* (ADR-010); resiliência leve (ADR-011); ADR-013 — `saga_pedido` com estados `INICIADA/RESERVANDO/COBRANDO/CONFIRMANDO/CONCLUIDA/COMPENSANDO/COMPENSADA/FALHOU/AGUARDANDO`, retomada no bootstrap e por endpoint RBAC, no máximo 3 retomadas, compensação se a reserva expirou ou as tentativas se esgotaram, seis cenários forçados com teste cada.
DEPENDÊNCIAS: BR-01, BR-02 e BR-03 integradas na base; nenhuma dependência de tarefa pendente.

CRITÉRIOS DE ACEITE:
- Tabela `saga_pedido` criada no banco do Pedido (e equivalente em memória), com estado/passo/tentativas persistidos antes de cada chamada a outro contexto; `saga.execucoes` continua como auditoria.
- Teste simulando reinício: com a saga interrompida em passo intermediário, `retomarSagasPendentes()` conclui ou compensa **sem cobrar duas vezes, sem duplicar reserva e sem duplicar eventos**; cenário também verificado no PostgreSQL com as três `DATABASE_URL_*`.
- Seis testes nomeados, um por cenário forçado do §5.4: sem vagas; pagamento recusado; timeout com retry idempotente; cozinha cancela turno após pagamento; Pagamento fora durante a saga (circuito aberto → `AGUARDANDO`/compensação); mensagem duplicada com efeito único.
- `POST /api/saga/retomar` com RBAC `gestao`; bootstrap chama a retomada sem quebrar a subida.
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes; nenhuma suíte existente removida ou enfraquecida.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build`. `test:pg` requer as três `DATABASE_URL_*`. Serviços externos simulados; sem credenciais reais.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-05-saga-recuperacao`, worktree `/tmp/opencode/ru-digital-br-05`, base `feat/requisitos-ru-digital` (9b77428). TDD: testes novos escritos antes da implementação (falharam por módulo/store ausentes) e, em seguida, implementação mínima até ficarem verdes.
- Arquivos alterados/adicionados:
  - `src/server/saga/sagaPedidoStore.ts` (novo): repositório `saga_pedido` em memória e PostgreSQL (DDL reaproveitada), com `gravarSagaPedido`, `obterSagaPedido`, `listarSagasPendentes`, `initSagaPedidoStore`.
  - `src/server/saga/fazerPedidoSaga.ts`: máquina de estados com checkpoint antes de Reserva/Pagamento/Confirmação/Compensação, reexecução idempotente, `eventoIdSaga`, `MAX_RETOMADAS = 3`, `retomarSagasPendentes()`, `initSagaStore()` expondo a retomada; `AGUARDANDO` com circuito aberto; auditoria `saga.execucoes` atualizada na retomada.
  - `src/server/contexts/pedido.ts`: DDL `SQL_CRIAR_SAGA_PEDIDO` no banco do Pedido.
  - `src/types/ru.ts`: `EstadoSagaPedido`, `DadosSagaPedido`, `PayloadSagaPedido`, `RegistroSagaPedido` e `AGUARDANDO` na auditoria.
  - `server.ts`: retomada no bootstrap (sem quebrar a subida) e `POST /api/saga/retomar` com `requireAuth` + `requireRole('gestao')`.
  - Testes novos: `src/server/__tests__/saga-recuperacao.test.ts` (4), `src/server/__tests__/saga-cenarios-forcados.test.ts` (6, um por cenário do §5.4), `src/server/__tests__/postgres-saga-retomada.test.ts` (1), `e2e/sistema.spec.ts` (1 teste de RBAC da retomada).
  - Documentação permitida: `docs/adr/0013-recuperacao-saga.md` (registro), `docs/explicacoes/d5-saga.md`, `README.md`.
- Comandos/resultados (28/11/2026, todos verdes):
  - `npm run lint` — OK (`tsc --noEmit`).
  - `npm test` — 18 arquivos, 81 testes aprovados, 13 pulados (PG); base antes da mudança: 71 aprovados.
  - `npm run test:pg` com as três `DATABASE_URL_*` — 7 arquivos, 13 testes aprovados (12 existentes + 1 novo de retomada no PostgreSQL).
  - `npm run test:e2e` — 8 testes aprovados, incluindo RBAC 401/403/200 do endpoint de retomada.
  - `npm run build` — OK.
  - Cadeia completa executada na ordem do brief, com as `DATABASE_URL_*` escopadas apenas a `test:pg`.
- Decisões operacionais (sem mudança de ADR): `AGUARDANDO` quando o circuito do Pagamento está aberto; a retomada compensa se ele continuar aberto, ou tenta a cobrança com `paymentAttemptId = correlationId` se fechou; reserva expirada ou `tentativas >= 3` compensam; IDs de evento determinísticos (`correlationId:tipo`) e checagem da fila por `comandaId` impedem duplicação na retomada; `saga.execucoes` passa a refletir o estado final após a retomada.
- Observações/limitações: ao exportar as `DATABASE_URL_*` para toda a cadeia, os testes unitários legados passam a usar o PostgreSQL compartilhado e falham por estado pré-existente de execuções anteriores (ex.: chave idempotente fixa `RU-TESTE-3::TENTATIVA-TESTE-3` já `APROVADO`); por isso as URLs foram escopadas somente a `test:pg`, conforme o brief. Nenhuma dependência adicionada; `package-lock.json` gerado pelo `npm install` obrigatório foi removido (o projeto usa `bun.lock`).
- Pendências: revisão/integração pelo orquestrador; branch e worktree mantidos disponíveis, sem commit, merge ou push.
- Revisão e integração (orquestrador, 28/11/2026): diff conferido com os limites do brief (sem `docs/agentes/`, ADRs 0000-0012, auth, dependências novas); store, checkpoints e retomada revisados no código, inclusive reexecução com `paymentAttemptId = correlationId` e IDs de evento determinísticos; suíte reproduzida no worktree — `npm run lint` OK, `npm test` 81/13 skip (6 cenários forçados + 4 de retomada), `npm run test:pg` 13/13 (retomada no PostgreSQL), `npm run test:e2e` 8/8, `npm run build` OK. Commit do operário `f66301b` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`fbd647c`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana do PR #1.
