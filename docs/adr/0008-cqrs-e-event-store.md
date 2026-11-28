# ADR-008 — Read model CQRS com event store em processo

Data: 28/11/2026

## Contexto

RF-21/RF-22 pedem uma projeção de leitura alimentada por eventos e reconstruível por replay. Ainda não havia broker/outbox no projeto.

## Opções consideradas

1. Ler diretamente dos três bancos no BFF — acoplamento e três consultas por tela.
2. Projeção alimentada por eventos com envelope padrão, persistidos em `readmodel.eventos`, com relay em processo.
3. Redis externo — infraestrutura adicional sem necessidade imediata.

## Decisão

Criar `src/server/readmodel/readModel.ts` com event store, projeção `readmodel.pedidos` e `reconstruirReadModel()`. Eventos são publicados pela SAGA e pela cozinha com `eventId`, `eventType`, `occurredAt`, `correlationId`, `aggregateId`, `version` e `context`.

## Consequências

- Uma consulta devolve pedido, pagamento e preparo; `POST /api/bff/reconstruir` reaplica todos os eventos.
- **Decisão temporária:** o barramento ainda é em processo. O BR-01 trocará a publicação por RabbitMQ + Outbox sem alterar as projeções.
- O escopo de Event Sourcing permanece limitado ao ledger financeiro; os demais agregados usam estado + eventos de projeção.
