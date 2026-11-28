# D5 — SAGA (explicação para a vitrine)

**O que foi feito:** orquestrador em `src/server/saga/fazerPedidoSaga.ts`, com histórico em `saga.execucoes` e `saga.etapas` e `correlationId` por execução. Ordem: Pedido (`PENDENTE`) → Preparo (reserva) → Pagamento (cobrança idempotente) → Pedido (confirmação com código de retirada) → Preparo (fila).

**Compensações implementadas:** sem vagas → `FALHOU` sem cobrança; pagamento recusado/indisponível → libera reserva e cancela; falha na cozinha → estorna, libera reserva e cancela.

**Por quê:** orquestrada deixa o fluxo explícito e testável; reservar antes de cobrar evita debitar um pedido que a cozinha não pode atender.

**Evidência:** testes forçam cada falha, inclusive com `vi.mock` para derrubar a etapa de Preparo. Falta a recuperação da SAGA após reinício do orquestrador — o histórico hoje é auditoria, não máquina retomável.
