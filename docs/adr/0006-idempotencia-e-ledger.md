# ADR-006 — Idempotência de cobrança e ledger append-only

Data: 28/11/2026

## Contexto

Retries da SAGA e mensagens duplicadas não podem cobrar duas vezes; o histórico financeiro precisa ser auditável.

## Opções consideradas

1. Confiar apenas na lógica da SAGA e no `correlationId` em memória.
2. Tabela `pagamentos` com chave única (`orderId::paymentAttemptId`) e tabela `ledger` somente-leitura, ambas no banco do Pagamento.
3. Event Sourcing em todo o sistema.

## Decisão

Gravar cada tentativa de cobrança/estorno em `pagamentos` com `chave_idempotencia UNIQUE`, e cada movimento em `ledger` append-only (`CREDITO_RECARREGADO`, `DEBITO_EFETUADO`, `ESTORNO_EFETUADO`). O extrato `transacoes_carteira` permanece como projeção usada pela UI.

## Consequências

- Repetir a cobrança devolve o resultado original (`idempotente: true`) sem novo débito; estorno repetido não credita duas vezes.
- Concorrência no SQL é tratada por `SELECT ... FOR UPDATE`, unique constraint e releitura em caso de colisão (23505).
- Event Sourcing completo fica restrito ao ledger, conforme a especificação; o read model usa o event store próprio (ADR-008).
