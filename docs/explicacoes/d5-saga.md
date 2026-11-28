# D5 — SAGA (explicação para a vitrine)

**O que foi feito:** orquestrador em `src/server/saga/fazerPedidoSaga.ts`, com histórico em `saga.execucoes` e `saga.etapas` e `correlationId` por execução. Ordem: Pedido (`PENDENTE`) → Preparo (reserva) → Pagamento (cobrança idempotente) → Pedido (confirmação com código de retirada) → Preparo (fila).

**Compensações implementadas:** sem vagas → `FALHOU` sem cobrança; pagamento recusado/indisponível → libera reserva e cancela; falha na cozinha → estorna, libera reserva e cancela.

**Por quê:** orquestrada deixa o fluxo explícito e testável; reservar antes de cobrar evita debitar um pedido que a cozinha não pode atender.

**Recuperação (BR-05 / ADR-013):** a máquina de estados vive em `saga_pedido` no banco do Pedido (estado, passo atual, tentativas e payload), com checkpoint gravado antes de cada chamada a outro contexto. `retomarSagasPendentes()` roda no bootstrap e em `POST /api/saga/retomar` (somente gestão), no máximo 3 retomadas; reserva expirada ou tentativas esgotadas terminam em `COMPENSADA`. A reexecução usa `paymentAttemptId = correlationId` e reserva por `pedidoId`, e os eventos têm ID determinístico — não há cobrança, reserva ou evento duplicado. Circuito aberto do Pagamento deixa a saga em `AGUARDANDO` até a retomada.

**Evidência:** testes forçam cada falha, inclusive com `vi.mock` para derrubar a etapa de Preparo, simulam reinício em passo intermediário (memória e PostgreSQL) e verificam RBAC da retomada via E2E.
