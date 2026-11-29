# ADR-013 — Estado retomável da SAGA de fazer pedido

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026 como continuidade do D5)

## Contexto

O D5 exige `saga_pedido` com passo atual, estado e tentativas persistidos, além de recuperação
após reinício do orquestrador. Hoje `saga.execucoes` e `saga.etapas` são apenas auditoria
(ADR-005): não registram o passo em curso nem permitem retomada. A SAGA já é orquestrada, tem
compensações e executa operações idempotentes por `pedidoId` e `paymentAttemptId`
(ADRs 005, 006, 010 e 011).

## Opções consideradas

1. Usar a auditoria existente como estado — insuficiente: não há passo atual nem tentativas.
2. Tabela `saga_pedido` no banco do Pedido com máquina de estados persistida e retomada no
   bootstrap — explícita, testável e compatível com a fronteira do contexto Pedido.
3. Event Sourcing completo da SAGA — excessivo; o escopo de Event Sourcing já é o ledger
   financeiro (ADR-008).

## Decisão

Adotar a opção 2:

- Criar `saga_pedido` no banco do Pedido com `pedido_id` (chave primária), `correlation_id`,
  `estado`, `passo_atual`, `tentativas`, `payload` (JSONB com os dados necessários à retomada),
  `motivo`, `criado_em` e `atualizado_em`. `saga.execucoes` permanece como auditoria.
- Estados: `INICIADA`, `RESERVANDO`, `COBRANDO`, `CONFIRMANDO`, `CONCLUIDA`, `COMPENSANDO`,
  `COMPENSADA`, `FALHOU` e `AGUARDANDO`.
- Cada transição é persistida **antes** da chamada ao próximo contexto; eventos de domínio
  continuam sendo gravados na outbox na mesma transação do agregado (ADR-010).
- `initSagaStore()` passa a oferecer `retomarSagasPendentes()`, chamada no bootstrap do servidor
  e por um endpoint administrativo com RBAC (`POST /api/saga/retomar`).
- Premissas registradas para validação: no máximo **3 retomadas** por execução; as operações
  reexecutadas usam as mesmas chaves idempotentes (`paymentAttemptId = correlationId` e reserva
  por `pedidoId`), portanto não duplicam débito nem reserva; se a reserva expirou (10 min) ou as
  tentativas se esgotaram, a SAGA compensa (estorno + liberação + cancelamento) e termina em
  `COMPENSADA`.
- Os seis cenários de falha da especificação (§5.4) passam a ter **um teste automatizado cada**,
  com a falha forçada: sem vagas; pagamento recusado; timeout com retry idempotente; cozinha
  cancela turno após pagamento; Pagamento fora durante a saga (circuito aberto → `AGUARDANDO`
  ou compensação); mensagem duplicada entregue duas vezes (efeito único).

## Consequências

- A SAGA sobrevive a reinício do orquestrador sem cobrança ou reserva duplicada; o estado de
  cada pedido fica consultável.
- `server.ts` ganha a chamada de retomada no startup — único acoplamento novo entre bootstrap e
  orquestrador.
- Os limiares (3 retomadas, expiração de 10 min) são premissas explícitas, ajustáveis sem
  mudança de arquitetura.

## Registro de implementação (BR-05)

Implementado em `src/server/saga/fazerPedidoSaga.ts` e `src/server/saga/sagaPedidoStore.ts`, com
DDL em `src/server/contexts/pedido.ts`, bootstrap e endpoint em `server.ts`. Detalhes operacionais
observados na implementação:

- `INICIADA` é gravada logo após a comanda; `RESERVANDO`, `COBRANDO` e `CONFIRMANDO` são gravadas
  antes das chamadas a Preparo e Pagamento. `COMPENSANDO` antecede estorno/liberação/cancelamento.
- A auditoria `saga.execucoes` acompanha a transição (`AGUARDANDO` → `CONCLUIDA`/`COMPENSADA` na
  retomada) e recebe as etapas que faltavam, sem duplicar as já registradas.
- Eventos da SAGA usam `eventId = correlationId:tipoEvento`; a outbox e `processed_messages`
  garantem efeito único mesmo com redelivery e retomada.
- Circuito aberto do Pagamento leva a `AGUARDANDO`; a retomada compensa se o circuito continuar
  aberto, ou tenta a cobrança com a mesma chave se ele fechou. Reserva expirada ou 3 retomadas
  esgotadas também terminam em `COMPENSADA`.
