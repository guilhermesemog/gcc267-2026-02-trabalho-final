# ADR-005 — SAGA orquestrada no contexto Pedido

Data: 28/11/2026

## Contexto

A transação *fazer pedido* atravessa Pedido, Preparo e Pagamento e precisa de compensações explícitas e auditáveis.

## Opções consideradas

1. Coreografia: cada serviço reage a eventos — fluxo implícito e difícil de depurar.
2. Orquestração com coordenador no Pedido — fluxo explícito, testável e com histórico por `correlationId`.

## Decisão

Usar **orquestração** em `src/server/saga/fazerPedidoSaga.ts`, com etapas registradas em `saga.execucoes`/`saga.etapas`. Ordem atual: Pedido (PENDENTE) → Preparo (reserva) → Pagamento (cobrança) → Pedido (confirmação) + Preparo (fila).

## Consequências

- Cada falha tem compensação: sem vagas → `FALHOU`; pagamento recusado → libera reserva e cancela; cozinha falha → estorna, libera reserva e cancela.
- A cobrança usa `correlationId` como `paymentAttemptId`, tornando repetições idempotentes.
- A recuperação da SAGA após reinício do orquestrador ainda não existe (estado em `saga.execucoes` é auditoria, não máquina retomável) — pendência do D5.
