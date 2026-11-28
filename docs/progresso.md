# Progresso do RU Digital — estado em 28/11/2026

Este documento consolida **o que já foi entregue**, **as evidências** e **o que falta**, seguindo a especificação `docs/agentes/Especificação de Requisitos — RU Digital.md` e as decisões em `docs/adr/`. O método usado (TDD e construção incremental) está registrado em [`docs/abordagem-tdd.md`](abordagem-tdd.md).

## 1. Estado da entrega

| Item | Situação |
|---|---|
| Branch de trabalho | `feat/requisitos-ru-digital` — BR-01, BR-03 e BR-02 integrados (merges `406b4a5`, `db29d33`, `0c3ce2a`); commits publicados no fork em 28/11/2026 |
| Publicação | fork `joaopbrites/gcc267-2026-02-desafio-01` (a conta não tem escrita no upstream) — PR #1 atualizado com o push |
| Pull request | [PR #1](https://github.com/guilhermesemog/gcc267-2026-02-trabalho-final/pull/1) — aberto contra `main`; revisão humana pendente |
| Working tree | limpa, exceto `docs/agentes/` (arquivos fornecidos pela equipe, deliberadamente não versionados) |
| CI no GitHub | configurada no PR; ainda sem checks reportados na última consulta |
| Worktrees | apenas o worktree principal — BR-01, BR-03 e BR-02 integrados e limpos (BR-00b/00d/00f) |

## 2. O que foi entregue (com evidência)

| Requisito / padrão | Entrega | Evidência |
|---|---|---|
| Idempotência de cobrança e estorno (RF-15) | `pagamentos` com `chave_idempotencia UNIQUE`, resultado original em repetições, tratamento de colisão 23505 | `src/server/contexts/pagamento.ts`, `src/server/__tests__/idempotencia-ledger.test.ts`, `postgres-idempotencia.test.ts` (3 chamadas concorrentes) |
| Ledger append-only (RF-16) | eventos `CREDITO_RECARREGADO`, `DEBITO_EFETUADO`, `ESTORNO_EFETUADO`; extrato da UI preservado | `pagamento.ts`, `obterLedger()` |
| Cardápio por data/refeição e preço por categoria (RF-01..05, BR-02) | `pratos`, `cardapios`, `cardapio_itens`, `precos`; endpoints admin RBAC; categoria derivada do `vinculo`; recusa sem cobrança | `src/server/contexts/pedido.ts`, `cardapio-categoria.test.ts`, `postgres-cardapio.test.ts`, `e2e/z-cardapio.spec.ts`, ADR-012 |
| Turnos e capacidade (RF-17) | `turnos`, seed de 150 vagas, endpoint de criação | `preparo.ts`, `POST /api/preparo/turnos` |
| Reserva de porção (RF-18) | reserva idempotente por pedido, expiração de 10 min, liberação na compensação | `preparo.ts`, `reserva.test.ts`, `postgres-reserva.test.ts` (200 p/ 150) |
| SAGA reordenada (D5) | Pedido → reserva → pagamento → confirmação/fila, com compensações | `fazerPedidoSaga.ts`, `saga.test.ts`, `saga-preparo-falha.test.ts` (falha forçada com mock) |
| Codificação de retirada (RF-10/20) | código `RET-XXXXXXXX`, validação no balcão, retirada duplicada bloqueada | `pedido.ts`, `preparo.ts`, `retirada-cancelamento.test.ts`, `postgres-retirada.test.ts` |
| Cancelamento do comensal (RF-08) | estorno + liberação de reserva + `CANCELADO_USUARIO`, prazo de 15 min | `cancelarPedidoSaga.ts` |
| CQRS (RF-21/22) | event store, projeção `readmodel.pedidos`, endpoints BFF, replay | `src/server/readmodel/`, `readmodel.test.ts`, `postgres-readmodel.test.ts` |
| Mensageria (D4/BR-01) | RabbitMQ no Compose, exchange `topic` + DLQ, outbox nos 3 contextos, relay, `processed_messages` idempotente, replay preservado | `src/server/readmodel/{bus,rabbitBus,topologia,outbox,consumidor,messaging,projecao}.ts`, `mensageria.test.ts`, `postgres-outbox.test.ts`, ADR-010 |
| Resiliência e observabilidade (D7/BR-03) | timeout/retry idempotente, circuit breaker do Pagamento, `/health/live` e `/health/ready`, logs JSON, spans OTLP/HTTP ao Jaeger, BFF degradado | `src/server/db/{resiliencia,observabilidade}.ts`, `src/server/readmodel/bff.ts`, `docs/caos/roteiro.md`, 6 suítes, ADR-011 |
| Correção do bug de refresh/login | token no `sessionStorage`, restauração via `/api/auth/me`, Vite ignora arquivos de servidor | `src/api/client.ts`, `src/App.tsx`, `vite.config.ts`, E2E de regressão |
| Evidências arquiteturais (D1/D2/D8) | ADRs 000–012, Event Storming, C4, teste de arquitetura, explicações D1–D9, licença, template de PR | `docs/adr/`, `docs/dominio/`, `docs/explicacoes/`, `src/server/__tests__/arquitetura.test.ts` |
| CI | lint + unit + SQL (3 Postgres) + build + E2E + badge | `.github/workflows/ci.yml`, `README.md` |

### Suítes e resultados (reproduzidas no worktree do BR-02 em 28/11/2026)

| Comando | Resultado |
|---|---|
| `npm run lint` | ✅ |
| `npm test` | 71 passaram, 12 SQL ignorados (sem `DATABASE_URL_*`) |
| `npm run test:pg` (três `DATABASE_URL_*` exportadas) | 12 passaram |
| `npm run test:e2e` | 7 passaram (porta 3100, instância isolada) |
| `npm run build` | ✅ |
| `docker compose config -q` | ✅ (6 serviços declarados) |
| `docs/caos/roteiro.md` | executado no BR-03: readiness 503 com Pagamento degradado, saga compensou, BFF 200 degradado, circuito abriu na 5ª falha, trace único no Jaeger |

## 3. Cobertura da especificação

### Desafios

| Desafio | Situação | Comentário |
|---|---|---|
| D1 — Fundação | ✅ | README, docs, licença, CI e ADR-000 |
| D2 — Monólito modular | ✅ | módulos com API pública, teste de arquitetura, Event Storming e C4 |
| D3 — Serviços e contratos | ⚠️ | banco por contexto e BFF prontos; falta OpenAPI, testes de contrato e serviços separados |
| D4 — Mensageria | ✅ | RabbitMQ + outbox + idempotência + DLQ; aguardando revisão humana do PR |
| D5 — SAGA | ⚠️ | fluxo, compensações e resiliência na cobrança; falta estado retomável e todos os 6 cenários forçados |
| D6 — CQRS/Event Sourcing | ⚠️ | read model alimentado por consumidor de eventos, com replay; saldo da carteira ainda não derivado por replay com snapshot |
| D7 — Resiliência e observabilidade | ✅ | circuit breaker, retry/timeout, health checks, logs JSON, BFF degradado e Jaeger; aguardando revisão humana |
| D8 — Entrega e operação | ⚠️ | CI e roteiro do caos prontos; faltam Sonar/gitleaks e deploy reproduzível externo |

### Requisitos funcionais (resumo)

| Faixa | Situação |
|---|---|
| RF-01 a RF-03 (pratos, cardápio por data/refeição, preço por categoria) | ✅ — ADR-012 implementado; gestão por endpoints (sem tela dedicada de montagem) |
| RF-04 a RF-05 (consulta com vagas, escolha de data/refeição/turno/prato) | ✅ na API; UI exibe preço por categoria, sem seletor dedicado de data/refeição |
| RF-06 (9 estados do pedido) | ⚠️ — 5 estados implementados; os demais vivem no read model/fila |
| RF-07 a RF-10 (motivo, cancelamento, consulta, código) | ✅ |
| RF-11 a RF-14 (meios externos, recarga, estorno, falha injetável) | ⚠️ — só carteira; falha é booleana (sem `recusar`/`timeout`/`lento`) |
| RF-15 a RF-22 (idempotência, ledger, capacidade, reserva, cozinha, retirada, CQRS, replay) | ✅ |
| RF-23 (notificação bônus) | ❌ |
| RF-24 / RF-25 (JWT/RBAC, gateway/BFF) | ⚠️ — HMAC Bearer + perfis `aluno/cozinha/gestao`; BFF pronto e degradado |

### Requisitos não funcionais

| Faixa | Situação |
|---|---|
| RNF-01 / RNF-02 (subida e reprodutibilidade) | ⚠️ — Compose sobe web, 3 bancos, RabbitMQ e Jaeger |
| RNF-03 a RNF-05 (degradação, correlation-id em log, JSON logs) | ✅ — compensação, BFF degradado, logs JSON e trace ponta a ponta no Jaeger (versão leve, sem SDK) |
| RNF-06 (segurança) | ⚠️ — segredos fora do Git, scrypt, RBAC; faltam gitleaks e checagem OWASP |
| RNF-07 / RNF-08 (p95, cobertura 70%, Sonar) | ❌ — não medidos |
| RNF-09 / RNF-10 (custo, config por env) | ✅ — `.env.example` ampliado com `RABBITMQ_URL`, `TRACING_ENABLED` e endpoint OTLP |

## 4. O que falta — priorização

| Ordem | Tarefa | Brief | Impacto |
|---|---|---|---|
| 1 | Revisão e integração do PR #1 no upstream (revisão humana) | — | Publicação final; a conta só tem escrita no fork |
| 2 | ✅ BR-01 integrado: RabbitMQ + Outbox + `processed_messages` + DLQ | `docs/briefs/BR-01-mensageria-outbox.md` | D4 concluído |
| 3 | ✅ BR-03 integrado: resiliência, logs, Jaeger e roteiro do caos | `docs/briefs/BR-03-resiliencia-observabilidade.md` | D7 concluído |
| 4 | ✅ BR-02 integrado: cardápio por data/refeição e preço por categoria | `docs/briefs/BR-02-cardapio-data-categoria.md` | RF-01 a RF-05 concluídos na API |
| 5 | Contratos OpenAPI e serviços implantáveis separadamente | a criar (novo brief) | D3 e rubrica "≥2 serviços" |
| 6 | Recuperação da SAGA após reinício + 6 cenários de falha forçados | `docs/briefs/BR-05-saga-recuperacao-falhas.md` | D5 completo — próxima tarefa; ADR-013 aprovado |
| 7 | Event Sourcing do saldo da carteira com snapshot | a criar (novo brief) | D6 completo |
| 8 | SonarCloud, gitleaks, cobertura e deploy reproduzível | a criar (novo brief) | D8 completo |
| 9 | Notificação simulada (bônus) e meios externos/falha injetável rica | a criar (novo brief) | RF-23 e RF-11..14 |

`docs/briefs/BR-04-evidencias-arquitetura.md` está implementado e aguardando revisão/integração.

## 5. Riscos e decisões pendentes

- **Permissão:** a conta `joaopbrites` tem apenas leitura no upstream; o PR saiu de um fork.
- **Licença MIT:** escolhida para atender D1 — confirmar com a equipe.
- **Decisões:** ADR-010, ADR-011 e ADR-012 aprovadas em 28/11/2026. As próximas tarefas (itens 5 a 9) exigem novos briefs e decisões específicas (contratos, máquina de estado da SAGA, escopo do Event Sourcing da carteira, política de CI e de notificação).
- **Persona:** `docs/agentes/persona-arquiteto.md` descreve outro domínio (TastyIgniter/Laravel) e um arquivo de requisitos inexistente; a fonte de verdade adotada foi a especificação RU Digital.
- **Ambiente:** app em `http://localhost:3000` (memória) e três PostgreSQL no Docker (5433/5434/5435); BR-01 e BR-03 foram validados com override temporário de portas, sem tocar nos containers pré-existentes.
- **Mensageria:** ordem de consumo entre eventos de contextos diferentes pode divergir de `occurredAt`; o replay é determinístico.
- **Resiliência:** limiares seguem o ADR e não foram calibrados com carga real; telemetria OTLP é best-effort.
- **Cardápio:** preço é por cardápio/categoria (não por prato, conforme ADR-012); vínculo/data/refeição chegam ao Pedido via `AsyncLocalStorage` na rota HTTP, porque a SAGA não estava no escopo do brief — chamadas diretas à SAGA fora da rota usam o fallback legado (aluno/cardápio do dia).

## 6. Próximo passo recomendado

A sequência aprovada (BR-01 → BR-03 → BR-02) está integrada e publicada no fork. Próximo passo: BR-05 (D5 — SAGA retomável e seis cenários forçados), com ADR-013 já aprovado e brief pronto; depois D3 (OpenAPI/serviços). A revisão humana do PR #1 e a marcação final de `Concluída` nos briefs continuam pendentes.
