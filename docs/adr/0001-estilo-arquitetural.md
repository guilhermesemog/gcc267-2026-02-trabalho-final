# ADR-001 — Estilo arquitetural: monólito modular primeiro

Data: 28/11/2026

## Contexto

A especificação exige fronteiras corretas antes de processos separados ("fronteira primeiro, processo depois"). O projeto começou com um único servidor Express e três contextos em módulos.

## Opções consideradas

1. Microsserviços desde o início — fronteiras e processo ao mesmo tempo.
2. Monólito modular com módulos Pedido/Cardápio, Pagamento e Preparo, API pública interna e banco por contexto, com extração futura.
3. Aplicação em camadas sem fronteiras explícitas.

## Decisão

Manter o **monólito modular** enquanto as fronteiras não estiverem provadas por testes (arquitetura, SAGA, CQRS). A extração de serviços implantáveis sozinhos fica para os desafios seguintes.

## Consequências

- Menos infraestrutura no início; depuração e testes mais simples.
- A comunicação entre contextos ainda é chamada direta em processo; o BR-01 (broker/outbox) é o próximo passo para separar processo.
- O teste de arquitetura (`src/server/__tests__/arquitetura.test.ts`) impede acesso cruzado entre módulos enquanto o monólito vive.
