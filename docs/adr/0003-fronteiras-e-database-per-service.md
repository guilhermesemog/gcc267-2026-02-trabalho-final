# ADR-003 — Fronteiras e Database per Service

Data: 28/11/2026

## Contexto

Os contextos Pedido/Cardápio, Pagamento e Preparo precisam ser donos exclusivos de seus dados para permitir extração futura sem acoplamento.

## Opções consideradas

1. Um banco compartilhado com tabelas prefixadas por contexto.
2. Um banco PostgreSQL por contexto, com tabelas criadas por cada módulo e nenhuma consulta cruzada.
3. Banco único com schemas lógicos e chaves estrangeiras entre contextos.

## Decisão

Cada contexto tem **seu próprio PostgreSQL** (`pedido_db`, `pagamento_db`, `preparo_db`) e cria apenas suas tabelas. O read model CQRS usa tabelas próprias no banco do Pedido enquanto o monólito vive. Não há FK entre bancos; a comunicação é por chamada de API/evento.

## Consequências

- Consistência eventual entre contextos; nunca 2PC.
- O healthcheck `/api/health` mostra `postgres`, `hybrid` ou `in-memory` por contexto.
- O teste de arquitetura verifica que nenhum módulo de contexto usa tabela de outro contexto.
- Existe um acoplamento temporário: readmodel no banco do Pedido; será removido quando o broker existir (BR-01).
