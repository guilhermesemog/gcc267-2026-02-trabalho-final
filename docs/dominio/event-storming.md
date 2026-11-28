# Event Storming — RU Digital

Data: 28/11/2026 · Baseado no comportamento implementado e na especificação de requisitos.

## Contextos delimitados

| Contexto | Agregados | Dono dos dados |
|---|---|---|
| Pedido / Cardápio | `Comanda`, `Refeicao`, `ExecucaoSaga` | `comandas`, `comanda_itens`, `refeicoes`, `saga.*`, `readmodel.*` |
| Pagamento | `Carteira`, `Pagamento`, `Ledger` | `carteiras`, `transacoes_carteira`, `pagamentos`, `ledger` |
| Preparo | `Turno`, `Reserva`, `Ticket` | `turnos`, `reservas`, `fila_preparo`, `fila_preparo_itens` |

## Comandos → Eventos

| Comando | Contexto | Evento resultante | Compensação |
|---|---|---|---|
| `FazerPedido` | Pedido (orquestrador) | `PedidoCriado` | `PedidoCancelado` |
| `ReservarPorcao` | Preparo | `PorcaoReservada` / `ReservaFalhou` | `ReservaLiberada` |
| `CobrarPedido` | Pagamento | `PagamentoAprovado` / `PagamentoRecusado` | `PagamentoEstornado` |
| `ConfirmarPedido` | Pedido | `PedidoConfirmado` (gera `codigoRetirada`) | — |
| `EnviarParaCozinha` | Preparo | (ticket com status `recebido`) | estorno + liberação |
| `IniciarPreparo` / `MarcarPronto` / `Retirar` | Preparo | `PreparoIniciado` / `PedidoPronto` / `PedidoRetirado` | transição inválida bloqueada |
| `CancelarPedido` | Pedido | `PagamentoEstornado`, `ReservaLiberada`, `PedidoCancelado` | idempotente por `correlationId` |

## Fluxo da SAGA (eventos observáveis)

```mermaid
flowchart LR
  A[PedidoCriado] --> B[PorcaoReservada]
  B --> C[PagamentoAprovado]
  C --> D[PedidoConfirmado]
  D --> E[PreparoIniciado]
  E --> F[PedidoPronto]
  F --> G[PedidoRetirado]
  B -- sem vagas --> X[ReservaFalhou] --> Y[PedidoCancelado]
  C -- recusado --> Z[PagamentoRecusado] --> L[ReservaLiberada] --> Y
  D -- falha cozinha --> S[PagamentoEstornado] --> L
```

## Políticas descobertas

- Nunca cobrar antes de reservar capacidade (ADR-007).
- Toda cobrança é idempotente por `orderId + paymentAttemptId` (ADR-006).
- Reserva não paga expira em 10 minutos; retirada exige código único e status `pronto` (RF-18/RF-20).
- O read model é projeção dos eventos, não leitura direta dos bancos dos contextos (ADR-008).

## Lacunas conhecidas

- Ainda não há exchange/fila real: eventos usam barramento em processo (BR-01).
- Não há retry/circuit breaker nem traces distribuídos (BR-03).
- Cancelamento do usuário respeita o prazo de 15 min, mas a recuperação da SAGA após restart ainda não existe.
