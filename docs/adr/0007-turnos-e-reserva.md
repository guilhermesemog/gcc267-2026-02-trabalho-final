# ADR-007 — Reserva de porção antes da cobrança

Data: 28/11/2026

## Contexto

A especificação exige capacidade por turno, reserva com expiração e compensação por falta de vagas antes de qualquer débito.

## Opções consideradas

1. Manter a ordem antiga (Pedido → Pagamento → Fila) e tratar capacidade depois.
2. Reservar a porção no Preparo antes de cobrar; liberar a reserva se o pagamento falhar; confirmar a reserva após o pagamento.
3. Reservar no Pagamento, acoplando carteira e capacidade.

## Decisão

Adicionar `turnos` e `reservas` ao contexto Preparo e reordenar a SAGA para **reservar → cobrar → confirmar**. A reserva é idempotente por `pedidoId`, expira em 10 minutos se não paga e é liberada nas compensações. `turnoId` é opcional para preservar a UI existente.

## Consequências

- `SELECT ... FOR UPDATE` no turno serializa reservas concorrentes; teste com 200 requisições para 150 vagas aprovou exatamente 150.
- Sem vagas, a comanda vira `FALHOU`, nenhuma cobrança ocorre e a fila da cozinha não é tocada.
- A UI continua funcionando sem enviar `turnoId`; uma próxima iteração pode expor a escolha de turno.
