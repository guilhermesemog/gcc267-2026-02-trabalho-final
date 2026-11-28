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

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.
