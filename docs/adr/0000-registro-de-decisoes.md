# ADR-000 — Registro de decisões

Data: 27/08/2026 (atualizado em 28/11/2026)

## Contexto

A equipe precisava escolher o domínio do Projeto Integrador I (GCC267, 2026/2, Turma 14A) e registrar as decisões arquiteturais para explicá-las na vitrine.

## Opções consideradas

1. Restaurante Universitário (D6) — pedido, pagamento e preparo com transação distribuída.
2. Outros domínios do catálogo da disciplina, sem fronteiras naturais para SAGA.

## Decisão

Adotar o domínio **Restaurante Universitário**, com os contextos Pedido/Cardápio, Pagamento e Preparo e a transação *fazer pedido* como núcleo da SAGA.

## Consequências

- A rubrica de arquitetura distribuída pode ser exercitada com fronteiras reais e compensações.
- A interface web é secundária; o foco é fronteira, consistência, resiliência, testes e documentação.

## Índice de ADRs

| ADR | Decisão | Situação |
|---|---|---|
| [0000](0000-registro-de-decisoes.md) | Domínio RU Digital | Aceita |
| [0001](0001-estilo-arquitetural.md) | Monólito modular com extração futura | Aceita |
| [0002](0002-stack.md) | TypeScript, Express, React/Vite, PostgreSQL | Aceita |
| [0003](0003-fronteiras-e-database-per-service.md) | Fronteiras e banco por contexto | Aceita |
| [0004](0004-bff.md) | BFF único, rotas `/api/bff` | Aceita |
| [0005](0005-saga-orquestrada.md) | SAGA orquestrada no Pedido | Aceita |
| [0006](0006-idempotencia-e-ledger.md) | Idempotência e ledger append-only | Aceita |
| [0007](0007-turnos-e-reserva.md) | Reserva antes da cobrança | Aceita |
| [0008](0008-cqrs-e-event-store.md) | Read model com event store em processo | Aceita (temporária) |
| [0009](0009-sessao-e-hmr.md) | Sessão no sessionStorage e HMR isolado | Aceita |
| [0010](0010-mensageria-outbox.md) | RabbitMQ, Outbox e entrega *at-least-once* | Aceita |
| [0011](0011-resiliencia-observabilidade.md) | Resiliência e observabilidade (versão leve) | Aceita |
| [0012](0012-cardapio-data-categoria.md) | Cardápio por data/refeição e preço por categoria | Aceita |
| [0013](0013-recuperacao-saga.md) | Estado retomável da SAGA de fazer pedido | Aceita |
| [0014](0014-perfis-servico-e-contratos-json.md) | Implantação por perfis e contratos OpenAPI em JSON | Aceita |
| [0015](0015-event-sourcing-carteira.md) | Event Sourcing da carteira com snapshot a cada 10 eventos | Aceita |
| [0016](0016-qualidade-ci-e-deploy.md) | Qualidade, segredos e deploy reproduzível | Aceita |
| [0017](0017-contratos-minimos-e-aliases.md) | Contratos mínimos da spec reduzida via aliases | Aceita |
| [0018](0018-extracao-servicos-http.md) | Extração de Pagamento e Preparo com chamadas HTTP | Aceita |
| [0019](0019-biblioteca-resiliencia.md) | Biblioteca de resiliência (opossum) | Aceita |

### Mapa simples: ADRs esperados pelo enunciado × ADRs reais

A Seção 7 da spec reduzida prevê um ADR por desafio (ADR-001 a ADR-006). A numeração real cresceu com
decisões adicionais; o mapa abaixo liga cada decisão esperada ao ADR que a registra. Nenhum ADR
anterior foi renumerado.

| Desafio / ADR esperado | ADR real que cobre a decisão |
|---|---|
| D1 — ADR-000 (domínio RU) | [0000](0000-registro-de-decisoes.md) — domínio RU Digital |
| D2 — ADR-001 (estilo arquitetural) | [0001](0001-estilo-arquitetural.md) — monólito modular com extração futura |
| D3 — ADR-002 (fronteiras e BFF) | [0003](0003-fronteiras-e-database-per-service.md) (fronteiras) + [0004](0004-bff.md) (BFF); stack em [0002](0002-stack.md) |
| D4 — ADR-003 (broker, outbox, idempotência) | [0010](0010-mensageria-outbox.md) (RabbitMQ/Outbox) + [0006](0006-idempotencia-e-ledger.md) (idempotência) |
| D5 — ADR-004 (coreografada × orquestrada) | [0005](0005-saga-orquestrada.md) (orquestrada) + [0013](0013-recuperacao-saga.md) (estado retomável) |
| D6 — ADR-005 (read model CQRS) | [0008](0008-cqrs-e-event-store.md) — projeção de leitura alimentada por eventos |
| D7 — ADR-006 (resiliência) | [0011](0011-resiliencia-observabilidade.md) + [0019](0019-biblioteca-resiliencia.md) (opossum) |

**Previstos no plano reduzido:** [0017](0017-contratos-minimos-e-aliases.md) (contratos mínimos via
aliases, BR-10), [0018](0018-extracao-servicos-http.md) (extração HTTP de Pagamento e Preparo,
BR-11/BR-12) e [0019](0019-biblioteca-resiliencia.md) (opossum no BFF, BR-13). Os três ADRs já estão
escritos; a implementação correspondente segue na fila BR-10 a BR-13.

**Fonte de verdade atual:** `docs/escopo-reduzido-oficial.md`. Os ADRs 0000-0016 documentam a implementação anterior, que permanece; os ADRs 0017-0019 registram as decisões do escopo reduzido.

Worktrees e branches são provisionados conforme o brief primário [BR-00](../briefs/BR-00-orquestracao-worktrees.md).
