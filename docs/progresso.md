# Progresso do RU Digital — estado em 28/11/2026

Este documento consolida **o que já foi entregue**, **as evidências** e **o que falta**, agora sob a fonte de verdade `docs/escopo-reduzido-oficial.md` e as decisões em `docs/adr/`. O método usado (TDD e construção incremental) está registrado em [`docs/abordagem-tdd.md`](abordagem-tdd.md). As Seções 1 a 6 são o registro histórico da especificação ampliada; para fins de escopo vale apenas a Seção 0 abaixo.

## 0. Replanejamento para o escopo reduzido (28/11/2026)

### Nova fonte de verdade

`docs/escopo-reduzido-oficial.md` (registrada no commit `459550f`) substitui a especificação ampliada para fins de escopo. O código já entregue permanece e não será estendido; nenhum item fora do checklist da Seção 8 da nova spec é prometido. A visão de produto em `docs/visao-produto.md` foi realinhada à Seção 1 (problema, público e transação da SAGA).

### Lacunas do checklist (Seção 8 da nova spec)

| Item do checklist | Situação hoje | Lacuna / encaminhamento |
|---|---|---|
| ≥2 serviços implantáveis sozinhos | Perfis `SERVICE_ROLE` carregam os três contextos no mesmo processo (ADR-014) | Extrair Pagamento e Preparo com chamadas HTTP (BR-11 e BR-12) |
| Timeout, retry, Circuit Breaker | Resiliência interna, sem biblioteca dedicada | Usar `opossum` no BFF e no Núcleo→Pagamento (BR-13, ADR-019) |
| Contratos mínimos | Rotas e respostas ainda seguem a spec ampliada | `POST /pedidos` → 202, `/bff/meus-pedidos`, `/cozinha/fila`, `/admin/gateway/falha`, cabeçalho `comensalId` via aliases (BR-10, ADR-017) |
| README que sobe do zero + roteiro do vídeo | README e roteiro do caos refletem a spec ampliada | README reprodutível e roteiro de vídeo alinhado às Seções 6 e 9 (BR-14) |

Os demais itens do checklist (3 contextos, 3 bancos, RabbitMQ, BFF, SAGA com compensação, read model CQRS, Outbox, consumidor idempotente, ADRs, correlation-id e CI) já têm evidência nas Seções 2 e 3.

### Decisões aprovadas

ADR-017 (aliases, sem quebrar rotas legadas), ADR-018 (extração HTTP com `PAGAMENTO_URL`/`PREPARO_URL` e fallback local), ADR-019 (`opossum` no BFF e no Núcleo→Pagamento). ADRs anteriormente escritos não foram renumerados.

### Plano N1-N6 (fila serial, por conflito de arquivos)

| Etapa | Tarefa | Entrega |
|---|---|---|
| N1 | ✅ BR-09 | Alinhamento documental ao escopo reduzido (visão, índice de ADRs, progresso) |
| N2 | ✅ BR-10 | Contratos mínimos da spec reduzida via aliases (integrado em `166c625`) |
| N3 | ✅ BR-11 | Extração do serviço de Pagamento (integrado em `eea365a`) |
| N4 | ✅ BR-12 | Extração do serviço de Preparo (integrado em `6c6a6d3`) |
| N5 | ✅ BR-13 | `opossum` no BFF (integrado em `3e78e8b`) |
| N6 | ✅ BR-14 | Roteiro de vídeo e README reprodutível (integrado em `c84b6c0`) |

As seções seguintes registram o estado da implementação anterior; a fila ativa é N1-N6 (BR-09 a BR-14).

## 1. Estado da entrega

| Item | Situação |
|---|---|
| Branch de trabalho | `feat/requisitos-ru-digital` — BR-01, BR-03, BR-02, BR-05, BR-06, BR-07 e BR-08 integrados (último merge `acacf9d`); commits publicados no fork |
| Publicação | fork `joaopbrites/gcc267-2026-02-desafio-01` — PR #1 atualizado com os pushes |
| Pull request | [PR #1](https://github.com/guilhermesemog/gcc267-2026-02-trabalho-final/pull/1) — aberto contra `main`; revisão humana pendente |
| Working tree | limpa, exceto `docs/agentes/` (arquivos fornecidos pela equipe, deliberadamente não versionados) |
| CI no GitHub | configurada com lint, unit, cobertura, SQL, build, E2E, gitleaks e job Sonar opcional; ainda sem checks reportados na última consulta |
| Worktrees | principal + `/tmp/opencode/ru-digital-br-08` (BR-08 integrado, aguardando brief primário de limpeza) |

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
| Evidências arquiteturais (D1/D2/D8) | ADRs 000–016, Event Storming, C4, teste de arquitetura, explicações D1–D9, licença, template de PR | `docs/adr/`, `docs/dominio/`, `docs/explicacoes/`, `src/server/__tests__/arquitetura.test.ts` |
| CI/CD e cobertura (D8/BR-08) | cobertura com gate de 70%, gitleaks, job Sonar opcional por secret, README reproduzível | `.github/workflows/ci.yml`, `vitest.config.ts`, `package.json`, `README.md`, ADR-016 |

### Suítes e resultados (reproduzidas no worktree do BR-08 em 28/11/2026)

| Comando | Resultado |
|---|---|
| `npm run lint` | ✅ |
| `npm test` | 108 passaram, 15 SQL ignorados (sem `DATABASE_URL_*`) |
| `npm run test:coverage` | 108 passaram; contexts 79,84% linhas / 72,88% branches / 95,65% funções; saga 91,95% linhas / 79,23% branches / 100% funções; total 82,79% — gate de 70% atendido |
| `npm run test:pg` (3 PostgreSQL limpos e isolados, portas 15433-15435) | 15 passaram |
| `npm run test:e2e` | 10 passaram (porta 3100, instância isolada) |
| `npm run build` | ✅ |
| `git diff --check` | ✅ |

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
| D8 — Entrega e operação | ✅ | CI com cobertura/gitleaks/Sonar opcional, README reproduzível e roteiro do caos; deploy externo pendente de decisão humana |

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
| RNF-06 (segurança) | ✅ na CI — gitleaks + segredos apenas em GitHub Secrets; checagem OWASP manual não formalizada |
| RNF-07 / RNF-08 (p95, cobertura 70%, Sonar) | ⚠️ — cobertura 82,79% e Sonar configurado por secret; p95 não medido |
| RNF-09 / RNF-10 (custo, config por env) | ✅ — `.env.example` ampliado com `RABBITMQ_URL`, `TRACING_ENABLED` e variáveis de perfil |

## 4. O que falta — priorização (registro histórico)

> Esta seção reflete a spec ampliada. Itens fora do checklist da spec reduzida não estão planejados;
> a fila ativa é a Seção 0 (N1-N6 / BR-09 a BR-14).

| Ordem | Tarefa | Brief | Impacto |
|---|---|---|---|
| 1 | Revisão e integração do PR #1 no upstream (revisão humana) | — | Publicação final; a conta só tem escrita no fork |
| 2 | ✅ BR-01 integrado: RabbitMQ + Outbox + `processed_messages` + DLQ | `docs/briefs/BR-01-mensageria-outbox.md` | D4 concluído |
| 3 | ✅ BR-03 integrado: resiliência, logs, Jaeger e roteiro do caos | `docs/briefs/BR-03-resiliencia-observabilidade.md` | D7 concluído |
| 4 | ✅ BR-02 integrado: cardápio por data/refeição e preço por categoria | `docs/briefs/BR-02-cardapio-data-categoria.md` | RF-01 a RF-05 concluídos na API |
| 5 | ✅ BR-05 integrado: `saga_pedido`, retomada e seis cenários forçados | `docs/briefs/BR-05-saga-recuperacao-falhas.md` | D5 concluído |
| 6 | ✅ BR-06 integrado: contratos OpenAPI e implantação por perfis | `docs/briefs/BR-06-contratos-perfis-servico.md` | D3 concluído |
| 7 | ✅ BR-07 integrado: Event Sourcing da carteira com snapshot e replay | `docs/briefs/BR-07-event-sourcing-carteira.md` | D6 concluído |
| 8 | ✅ BR-08 integrado: cobertura, gitleaks, Sonar opcional e README | `docs/briefs/BR-08-cicd-cobertura.md` | D8 concluído |
| 9 | Notificação simulada (RF-23), meios externos/falha injetável rica (RF-11..14) e estados extras do pedido (RF-06) | — | ❌ Fora de escopo na spec reduzida — não será feito |
| 10 | Deploy externo em camada gratuita e ativação do SonarCloud | — | ❌ Fora de escopo na spec reduzida — basta deploy local reprodutível via Compose |

`docs/briefs/BR-04-evidencias-arquitetura.md` está implementado e aguardando revisão/integração.

## 5. Riscos e decisões pendentes

- **Permissão:** a conta `joaopbrites` tem apenas leitura no upstream; o PR saiu de um fork.
- **Licença MIT:** escolhida para atender D1 — confirmar com a equipe.
- **Decisões:** ADR-010 a 016 aprovadas. Itens 9 e 10 exigem decisões humanas (provedor de notificação/meios externos, conta SonarCloud e plataforma de deploy).
- **Persona:** `docs/agentes/persona-arquiteto.md` descreve outro domínio (TastyIgniter/Laravel) e um arquivo de requisitos inexistente; a fonte de verdade adotada foi a especificação RU Digital.
- **Ambiente:** app em `http://localhost:3000` (memória) e três PostgreSQL no Docker (5433/5434/5435); validações com Compose usaram override temporário, sem tocar nos containers pré-existentes.
- **Mensageria:** ordem de consumo entre eventos de contextos diferentes pode divergir de `occurredAt`; o replay é determinístico.
- **Resiliência:** limiares seguem o ADR e não foram calibrados com carga real; telemetria OTLP é best-effort.
- **Cardápio:** preço é por cardápio/categoria (ADR-012); vínculo/data/refeição chegam ao Pedido via `AsyncLocalStorage` na rota HTTP — chamadas diretas à SAGA usam o fallback legado.
- **Implantação (ADR-014):** contextos seguem carregados em todos os processos; comunicação entre eles ainda é em processo — "implantável sozinho" é container independente, não isolamento total.
- **Testes SQL:** as `DATABASE_URL_*` devem ser escopadas somente a `test:pg` e apontar para bancos limpos; contra os bancos pré-existentes, 2 testes falham por capacidade de turno já esgotada (estado acumulado, não regressão).
- **Carteira (ADR-015):** migração idempotente de `snapshot_evento_id`/`ledger.seq`; replay do saldo não reescreve `transacoes_carteira`.
- **Cobertura (ADR-016):** gate em `contexts/**` e `saga/**`; `bun.lock` não foi regenerado (bun indisponível), a CI usa `npm install`.

## 6. Estado final da rodada

Os seis briefs do plano da spec reduzida (BR-09 a BR-14) estão implementados, revisados, integrados e publicados no fork; todos os worktrees/branches de tarefa foram limpos por briefs primários próprios (`BR-00o` a `BR-00z`). O registro anterior, da especificação ampliada, permanece como histórico. A marcação de `Concluída` e o merge no upstream dependem da **revisão humana**. Fora de escopo pela spec reduzida: RF-06/RF-11..14/RF-23, SonarCloud ativo e deploy em nuvem. A gravação do vídeo e a execução manual dos comandos com Docker dependem da equipe.
