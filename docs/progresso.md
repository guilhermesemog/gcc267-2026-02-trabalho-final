# Progresso do RU Digital — estado em 28/11/2026

Este documento consolida **o que já foi entregue**, **as evidências** e **o que falta**, seguindo a especificação `docs/agentes/Especificação de Requisitos — RU Digital.md` e as decisões em `docs/adr/`. O método usado (TDD e construção incremental) está registrado em [`docs/abordagem-tdd.md`](abordagem-tdd.md).

## 1. Estado da entrega

| Item | Situação |
|---|---|
| Branch de trabalho | `feat/requisitos-ru-digital` — BR-01, BR-03, BR-02, BR-05, BR-06 e BR-07 integrados (último merge `cd23991`); commits publicados no fork |
| Publicação | fork `joaopbrites/gcc267-2026-02-desafio-01` — PR #1 atualizado com os pushes |
| Pull request | [PR #1](https://github.com/guilhermesemog/gcc267-2026-02-trabalho-final/pull/1) — aberto contra `main`; revisão humana pendente |
| Working tree | limpa, exceto `docs/agentes/` (arquivos fornecidos pela equipe, deliberadamente não versionados) |
| CI no GitHub | configurada no PR; ainda sem checks reportados na última consulta |
| Worktrees | principal + `/tmp/opencode/ru-digital-br-07` (BR-07 integrado, aguardando brief primário de limpeza) |

## 2. O que foi entregue (com evidência)

| Requisito / padrão | Entrega | Evidência |
|---|---|---|
| Idempotência de cobrança e estorno (RF-15) | `pagamentos` com `chave_idempotencia UNIQUE`, resultado original em repetições, tratamento de colisão 23505 | `src/server/contexts/pagamento.ts`, `src/server/__tests__/idempotencia-ledger.test.ts`, `postgres-idempotencia.test.ts` (3 chamadas concorrentes) |
| Ledger append-only e Event Sourcing da carteira (RF-16/D6) | `ledger` como event store, `carteiras.saldo` + `snapshot_evento_id` como snapshot compactado a cada 10 eventos, replay por API RBAC, extrato preservado | `pagamento.ts`, `event-sourcing-carteira.test.ts`, `postgres-event-sourcing.test.ts`, `replay-carteira-http.test.ts`, `e2e/z-replay-carteira.spec.ts`, ADR-015 |
| Cardápio por data/refeição e preço por categoria (RF-01..05, BR-02) | `pratos`, `cardapios`, `cardapio_itens`, `precos`; endpoints admin RBAC; categoria derivada do `vinculo`; recusa sem cobrança | `src/server/contexts/pedido.ts`, `cardapio-categoria.test.ts`, `postgres-cardapio.test.ts`, `e2e/z-cardapio.spec.ts`, ADR-012 |
| Turnos e capacidade (RF-17) | `turnos`, seed de 150 vagas, endpoint de criação | `preparo.ts`, `POST /api/preparo/turnos` |
| Reserva de porção (RF-18) | reserva idempotente por pedido, expiração de 10 min, liberação na compensação | `preparo.ts`, `reserva.test.ts`, `postgres-reserva.test.ts` (200 p/ 150) |
| SAGA retomável e 6 cenários forçados (D5/BR-05) | `saga_pedido` com estado/passo/tentativas, checkpoints, retomada no bootstrap e por API RBAC, 6 cenários do §5.4 com teste cada | `src/server/saga/sagaPedidoStore.ts`, `fazerPedidoSaga.ts`, `saga-recuperacao.test.ts`, `saga-cenarios-forcados.test.ts`, `postgres-saga-retomada.test.ts`, ADR-013 |
| Contratos e implantação por perfis (D3/BR-06) | OpenAPI 3 em JSON por serviço, validação com `fetch`, `SERVICE_ROLE` com três serviços web no Compose | `contracts/*.json`, `src/server/http/`, `src/server/routes/`, `services/*.ts`, `contratos-perfis.test.ts`, ADR-014 |
| Codificação de retirada (RF-10/20) | código `RET-XXXXXXXX`, validação no balcão, retirada duplicada bloqueada | `pedido.ts`, `preparo.ts`, `retirada-cancelamento.test.ts`, `postgres-retirada.test.ts` |
| Cancelamento do comensal (RF-08) | estorno + liberação de reserva + `CANCELADO_USUARIO`, prazo de 15 min | `cancelarPedidoSaga.ts` |
| CQRS (RF-21/22) | event store, projeção `readmodel.pedidos`, endpoints BFF, replay | `src/server/readmodel/`, `readmodel.test.ts`, `postgres-readmodel.test.ts` |
| Mensageria (D4/BR-01) | RabbitMQ no Compose, exchange `topic` + DLQ, outbox nos 3 contextos, relay, `processed_messages` idempotente, replay preservado | `src/server/readmodel/{bus,rabbitBus,topologia,outbox,consumidor,messaging,projecao}.ts`, `mensageria.test.ts`, `postgres-outbox.test.ts`, ADR-010 |
| Resiliência e observabilidade (D7/BR-03) | timeout/retry idempotente, circuit breaker do Pagamento, `/health/live` e `/health/ready`, logs JSON, spans OTLP/HTTP ao Jaeger, BFF degradado | `src/server/db/{resiliencia,observabilidade}.ts`, `src/server/readmodel/bff.ts`, `docs/caos/roteiro.md`, 6 suítes, ADR-011 |
| Correção do bug de refresh/login | token no `sessionStorage`, restauração via `/api/auth/me`, Vite ignora arquivos de servidor | `src/api/client.ts`, `src/App.tsx`, `vite.config.ts`, E2E de regressão |
| Evidências arquiteturais (D1/D2/D8) | ADRs 000–015, Event Storming, C4, teste de arquitetura, explicações D1–D9, licença, template de PR | `docs/adr/`, `docs/dominio/`, `docs/explicacoes/`, `src/server/__tests__/arquitetura.test.ts` |
| CI | lint + unit + SQL (3 Postgres) + build + E2E + badge | `.github/workflows/ci.yml`, `README.md` |

### Suítes e resultados (reproduzidas no worktree do BR-07 em 28/11/2026)

| Comando | Resultado |
|---|---|
| `npm run lint` | ✅ |
| `npm test` | 98 passaram, 15 SQL ignorados (sem `DATABASE_URL_*`) |
| `npm run test:pg` (3 PostgreSQL limpos e isolados, portas 15433-15435) | 15 passaram |
| `npm run test:e2e` | 10 passaram (porta 3100, instância isolada) |
| `npm run build` | ✅ |
| `docs/caos/roteiro.md` | executado no BR-03: readiness 503 com Pagamento degradado, saga compensou, BFF 200 degradado, circuito abriu na 5ª falha, trace único no Jaeger |

## 3. Cobertura da especificação

### Desafios

| Desafio | Situação | Comentário |
|---|---|---|
| D1 — Fundação | ✅ | README, docs, licença, CI e ADR-000 |
| D2 — Monólito modular | ✅ | módulos com API pública, teste de arquitetura, Event Storming e C4 |
| D3 — Serviços e contratos | ✅ | OpenAPI JSON por serviço, testes de contrato e três serviços web por perfil; aguardando revisão humana |
| D4 — Mensageria | ✅ | RabbitMQ + outbox + idempotência + DLQ; aguardando revisão humana do PR |
| D5 — SAGA | ✅ | estado retomável em `saga_pedido` e seis cenários forçados; aguardando revisão humana |
| D6 — CQRS/Event Sourcing | ✅ | read model por eventos + replay; carteira event-sourced com snapshot e replay por API; aguardando revisão humana |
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
| RF-24 / RF-25 (JWT/RBAC, gateway/BFF) | ✅ na API — RBAC e BFF com três perfis de implantação; UI permanece mínima |

### Requisitos não funcionais

| Faixa | Situação |
|---|---|
| RNF-01 / RNF-02 (subida e reprodutibilidade) | ✅ — Compose sobe três web, 3 bancos, RabbitMQ e Jaeger; README documenta override de portas |
| RNF-03 a RNF-05 (degradação, correlation-id em log, JSON logs) | ✅ — compensação, BFF degradado, logs JSON e trace ponta a ponta no Jaeger (versão leve, sem SDK) |
| RNF-06 (segurança) | ⚠️ — segredos fora do Git, scrypt, RBAC; faltam gitleaks e checagem OWASP |
| RNF-07 / RNF-08 (p95, cobertura 70%, Sonar) | ❌ — não medidos |
| RNF-09 / RNF-10 (custo, config por env) | ✅ — `.env.example` ampliado com `RABBITMQ_URL`, `TRACING_ENABLED` e variáveis de perfil |

## 4. O que falta — priorização

| Ordem | Tarefa | Brief | Impacto |
|---|---|---|---|
| 1 | Revisão e integração do PR #1 no upstream (revisão humana) | — | Publicação final; a conta só tem escrita no fork |
| 2 | ✅ BR-01 integrado: RabbitMQ + Outbox + `processed_messages` + DLQ | `docs/briefs/BR-01-mensageria-outbox.md` | D4 concluído |
| 3 | ✅ BR-03 integrado: resiliência, logs, Jaeger e roteiro do caos | `docs/briefs/BR-03-resiliencia-observabilidade.md` | D7 concluído |
| 4 | ✅ BR-02 integrado: cardápio por data/refeição e preço por categoria | `docs/briefs/BR-02-cardapio-data-categoria.md` | RF-01 a RF-05 concluídos na API |
| 5 | ✅ BR-05 integrado: `saga_pedido`, retomada e seis cenários forçados | `docs/briefs/BR-05-saga-recuperacao-falhas.md` | D5 concluído |
| 6 | ✅ BR-06 integrado: contratos OpenAPI e implantação por perfis | `docs/briefs/BR-06-contratos-perfis-servico.md` | D3 concluído |
| 7 | ✅ BR-07 integrado: Event Sourcing da carteira com snapshot e replay | `docs/briefs/BR-07-event-sourcing-carteira.md` | D6 concluído |
| 8 | SonarCloud, gitleaks, cobertura e deploy reproduzível | `docs/briefs/BR-08-cicd-cobertura.md` | D8 completo — próxima tarefa; ADR-016 aprovado |
| 9 | Notificação simulada (bônus) e meios externos/falha injetável rica | a criar (novo brief) | RF-23 e RF-11..14 |

`docs/briefs/BR-04-evidencias-arquitetura.md` está implementado e aguardando revisão/integração.

## 5. Riscos e decisões pendentes

- **Permissão:** a conta `joaopbrites` tem apenas leitura no upstream; o PR saiu de um fork.
- **Licença MIT:** escolhida para atender D1 — confirmar com a equipe.
- **Decisões:** ADR-010 a 016 aprovadas (a 016 define Sonar por secret, cobertura com `@vitest/coverage-v8`, gitleaks e README reproduzível). Item 9 exige decisão sobre providers simulados.
- **Persona:** `docs/agentes/persona-arquiteto.md` descreve outro domínio (TastyIgniter/Laravel) e um arquivo de requisitos inexistente; a fonte de verdade adotada foi a especificação RU Digital.
- **Ambiente:** app em `http://localhost:3000` (memória) e três PostgreSQL no Docker (5433/5434/5435); validações com Compose usaram override temporário, sem tocar nos containers pré-existentes.
- **Mensageria:** ordem de consumo entre eventos de contextos diferentes pode divergir de `occurredAt`; o replay é determinístico.
- **Resiliência:** limiares seguem o ADR e não foram calibrados com carga real; telemetria OTLP é best-effort.
- **Cardápio:** preço é por cardápio/categoria (ADR-012); vínculo/data/refeição chegam ao Pedido via `AsyncLocalStorage` na rota HTTP — chamadas diretas à SAGA usam o fallback legado.
- **Implantação (ADR-014):** contextos seguem carregados em todos os processos; comunicação entre eles ainda é em processo — "implantável sozinho" é container independente, não isolamento total.
- **Testes SQL:** as `DATABASE_URL_*` devem ser escopadas somente a `test:pg` e apontar para bancos limpos; contra os bancos pré-existentes, 2 testes falham por capacidade de turno já esgotada (estado acumulado, não regressão).
- **Carteira (ADR-015):** migração idempotente de `snapshot_evento_id`/`ledger.seq`; replay do saldo não reescreve `transacoes_carteira`.

## 6. Próximo passo recomendado

Executar BR-08 (D8 — cobertura, gitleaks, Sonar por secret e README reproduzível), com ADR-016 aprovado e brief pronto. A revisão humana do PR #1 e a marcação final de `Concluída` nos briefs continuam pendentes.
