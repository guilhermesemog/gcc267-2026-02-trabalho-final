# Documento técnico do RU Digital — apoio à apresentação final

**Disciplina:** GCC267 · Projeto Integrador I · Domínio D6 — Restaurante Universitário (Pedido · Pagamento · Preparo)
**Versão:** 28/11/2026
**Fonte de verdade de escopo:** [`docs/escopo-reduzido-oficial.md`](../escopo-reduzido-oficial.md)
**Roteiro do vídeo:** [`docs/videos/roteiro.md`](../videos/roteiro.md)
**Índice de ADRs:** [`docs/adr/0000-registro-de-decisoes.md`](../adr/0000-registro-de-decisoes.md)

Este documento descreve **o programa como ele está implementado**, com nomes reais de arquivos, tabelas,
rotas, variáveis e comandos. Ele serve para dois fins: (1) dar ao professor uma descrição técnica
auditável do sistema; (2) permitir que qualquer integrante abra um arquivo e explique o que ele faz.
Tudo que aqui aparece pode ser verificado no repositório — não há descrição "de intenção".

---

## 1. O sistema em poucas linhas

**Problema:** filas e falta de previsibilidade no Restaurante Universitário.

**Público:** alunos (comensais) e cozinha.

**Transação que atravessa contextos (a SAGA):**
o comensal cria um pedido → o Preparo reserva uma porção no turno → o Pagamento cobra o valor fixo →
o Núcleo confirma o pedido e o envia para a fila da cozinha. Se o pagamento falha, a reserva é
liberada e o pedido é cancelado — sem débito e sem comanda pendurada.

**Publicação:** vídeo de ~9 minutos, sete blocos. Não há teste de carga nem teste do caos ao vivo;
a falha é injetada de propósito (`POST /admin/gateway/falha` com `recusar`) e revertida ao final.

---

## 2. Stack e estrutura do código

| Camada | Tecnologia | Por quê (ADR) |
|---|---|---|
| Linguagem/servidor | TypeScript, Node 22, Express | ADR-002: stack leve, sem abstrações "mágicas" |
| Banco por serviço | PostgreSQL 16 (3 instâncias no Compose) | ADR-003: nenhum serviço lê tabela de outro |
| Broker | RabbitMQ 3 (management) | ADR-010: eventos com entrega *at-least-once* |
| Cliente HTTP entre serviços | `fetch` nativo + `opossum` | ADR-018/019: extração real com circuit breaker |
| BFF/read model | Express + tabela desnormalizada | ADR-004/008/017: entrada única e leitura agregada |
| Observabilidade | logs JSON + OTLP/HTTP ao Jaeger | ADR-011: correlation-id sem SDK obrigatório |
| Testes | Vitest (unit/SQL) + Playwright (E2E) | Esteira local e CI |
| CI | GitHub Actions | build + lint + testes |

Estrutura relevante (todos os caminhos relativos à raiz):

```
server.ts                         entry point fino → src/server/http/app.ts
services/nucleo.ts                perfil Núcleo (SAGA + BFF + rotas de domínio)
services/pagamento.ts             perfil Pagamento (cobrar/estornar, API interna)
services/preparo.ts               perfil Preparo (turnos/reserva/fila, API interna)
src/server/http/app.ts            criarApp({ role }): monta só as rotas do perfil
src/server/routes/                rotas HTTP por contexto ( Pedido, Pagamento, Preparo, BFF, SAGA,
                                  saúde, auth legada e specMinima — aliases da spec reduzida)
src/server/contexts/              regras de domínio + SQL de cada contexto
src/server/saga/                  orquestrador, store retomável e checkpoints
src/server/clients/               clientes HTTP para Pagamento e Preparo (opossum)
src/server/readmodel/             projeção, eventos, outbox, consumidor e barramento
src/server/db/                    pools, variáveis, resiliência e observabilidade
src/types/ru.ts                   tipos de domínio (estados, eventos, respostas)
contracts/*.json                  OpenAPI 3 dos serviços e do BFF
docs/adr/                         decisões 0000–0019
docs/videos/roteiro.md            roteiro do vídeo (7 blocos)
```

### Scripts (package.json)

| Comando | O que faz |
|---|---|
| `npm run dev` | sobe o perfil `nucleo` em `tsx`, com fallback em memória |
| `npm run lint` | `tsc --noEmit` |
| `npm test` | Vitest (modo memória; testes SQL são ignorados sem `DATABASE_URL_*`) |
| `npm run test:pg` | Vitest contra PostgreSQL real (use bancos limpos) |
| `npm run test:e2e` | Playwright na porta isolada 3100 |
| `npm run build` | Vite (bundle do front mínimo) |

---

## 3. Arquitetura em execução

### 3.1 Mapa de contextos (C4 nível 1 — simplificado)

```mermaid
flowchart LR
  C[Comensal / Cozinha\nPostman ou curl] -->|HTTP| G[Gateway / BFF\nperfil nucleo :3000]
  subgraph Nucleo[Núcleo :3000]
    G --> P[Pedido + Cardápio de seed]
    G --> S[SAGA orquestrada\n+saga_pedido]
    G --> R[Read model / CQRS]
  end
  S -->|HTTP: cobrar / estornar| PG[Pagamento :3001\ndb_pagamento]
  S -->|HTTP: reservar / liberar / enfileirar| PR[Preparo :3002\ndb_preparo]
  G -->|HTTP: perfil / fila| PG
  G -->|HTTP: perfil / fila| PR
  S -. eventos via outbox .-> B[(RabbitMQ\nru.eventos)]
  B -. consumidor idempotente .-> R
  G -. OTLP/HTTP .-> J[Jaeger :16686]
  P --- DN[(db_nucleo\npedido_db)]
  PG --- DP[(db_pagamento\npagamento_db)]
  PR --- DQ[(db_preparo\preparo_db)]
```

### 3.2 Serviços, portas e containers

| Serviço Compose | Container | Porta no host | Perfil (`SERVICE_ROLE`) | Banco |
|---|---|---|---|---|
| `web-nucleo` | `ru-digital-web-nucleo` | 3000 | `nucleo` — Pedido, SAGA, BFF, read model | `ru-postgres-pedido` (5433) |
| `web-pagamento` | `ru-digital-web-pagamento` | 3001 | `pagamento` — cobrança/estorno | `ru-postgres-pagamento` (5434) |
| `web-preparo` | `ru-digital-web-preparo` | 3002 | `preparo` — turnos, reserva, fila | `ru-postgres-preparo` (5435) |
| `rabbitmq` | `ru-rabbitmq` | 5672 / 15672 | broker + painel | — |
| `jaeger` | `ru-jaeger` | 16686 / 4318 | traces OTLP/HTTP | — |

`src/server/http/app.ts` é o ponto de composição: `criarApp({ role })` registra apenas as rotas do
perfil. No perfil `nucleo`, o monólito completo continua montado (compatibilidade com as suítes e com
a spec ampliada anterior); nos perfis dedicados, só o contexto do serviço e os health checks.
`services/*.ts` fixam `SERVICE_ROLE` e chamam `iniciarServidor()`.

**Limitação declarada (ADR-014/018):** os três processos ainda carregam todos os contextos em
memória; a extração é real no plano de implantação e nas chamadas HTTP, mas não é um isolamento
total de código/banco entre processos. O fallback em processo existe para desenvolvimento e testes
quando `PAGAMENTO_URL`/`PREPARO_URL` não estão definidas.

### 3.3 Banco por contexto (tabelas principais)

| Banco | Tabelas | Dono |
|---|---|---|
| `pedido_db` (`db_nucleo`) | `comandas`, `comanda_itens`, `refeicoes`, `pratos`, `cardapios`, `cardapio_itens`, `precos`, `saga_pedido`, `saga.execucoes`, `saga.etapas`, `outbox`, `processed_messages`, `readmodel.eventos`, `readmodel.pedidos`, `auth.contas`, `auth.sessoes` | Núcleo |
| `pagamento_db` | `carteiras`, `pagamentos`, `ledger`, `transacoes_carteira`, `pagamento_config`, `gateway_falha_config`, `outbox` | Pagamento |
| `preparo_db` | `turnos`, `reservas`, `fila_preparo`, `fila_preparo_itens`, `outbox` | Preparo |

Nenhuma FK cruza bancos. As tabelas são criadas por DDL idempotente (`CREATE TABLE IF NOT EXISTS`)
no `init()` de cada contexto; migrações adicionais usam `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.

---

## 4. Contratos HTTP

### 4.1 Caminhos mínimos da spec reduzida (aliases — ADR-017)

| Método | Rota | Perfil | Corpo / cabeçalho | Resposta |
|---|---|---|---|---|
| `POST` | `/pedidos` | `nucleo` | `comensalId` no cabeçalho; corpo opcional | `202 { pedidoId }` |
| `GET` | `/bff/meus-pedidos` | `nucleo` | `comensalId` no cabeçalho | `{ pedidos:[...], degradado, aviso? }` |
| `GET` | `/cozinha/fila` | `nucleo` e `preparo` | — | `{ fila:[...] }` |
| `POST` | `/admin/gateway/falha` | `nucleo` e `pagamento` | `{ "modo": "normal" \| "recusar" \| "timeout" }` | `{ modo, pagamentoIndisponivel }` |

Sem `comensalId`, o alias usa a sessão JWT legada (quando enviada) ou o comensal de seed
`aluno-01`. Isso mantém as suítes antigas verdes sem trazer autenticação para o escopo novo.

### 4.2 API interna entre serviços (ADR-018)

| Serviço | Rotas |
|---|---|
| Pagamento | `POST /internal/pagamento/cobrar`, `POST /internal/pagamento/estornar`, `GET /internal/pagamento/perfil/:usuarioId` |
| Preparo | `POST /internal/preparo/reservar`, `POST /internal/preparo/liberar`, `POST /internal/preparo/confirmar`, `POST /internal/preparo/enfileirar`, `GET /internal/preparo/fila`, `GET /internal/preparo/reserva/:pedidoId` |

Todas propagam `X-Correlation-Id`. Em produção ficam em rede interna do Compose; não há sessão
nestas rotas porque autenticação está fora de escopo (RF-6 da spec reduzida).

### 4.3 Saúde e rotas legadas

`/health/live` (sempre 200), `/health/ready` (200/503 por contexto) e `/api/health` (compatibilidade).
As rotas `/api/...` da especificação ampliada permanecem disponíveis no perfil `nucleo`; o mapa
"nova × legada" está no README.

### 4.4 Exemplos de chamada (fluxo feliz)

```bash
curl -fsS http://127.0.0.1:3000/health/ready
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
curl -i -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/cozinha/fila
```

---

## 5. A SAGA de fazer pedido

### 5.1 Passos e compensações

| Passo | Serviço | Ação | Compensação |
|---|---|---|---|
| 1 | Núcleo | criar comanda `PENDENTE` | marcar `CANCELADO` |
| 2 | Preparo | reservar porção no turno (idempotente por `pedidoId`) | liberar reserva |
| 3 | Pagamento | cobrar valor fixo (`paymentAttemptId = correlationId`) | estornar (idempotente) |
| 4 | Núcleo | confirmar pedido e enviar para a fila da cozinha | — (passo final) |

```mermaid
sequenceDiagram
  participant G as Gateway/BFF
  participant S as SAGA (Núcleo)
  participant PR as Preparo
  participant PG as Pagamento
  participant R as Read model

  G->>S: POST /pedidos (comensalId)
  S->>S: grava INICIADA em saga_pedido
  S->>S: cria comanda PENDENTE + PedidoCriado
  S->>S: grava RESERVANDO
  S->>PR: reservar (HTTP ou local)
  alt sem vagas
    PR-->>S: ReservaFalhou
    S->>S: CANCELADO + PedidoCancelado
  else reservado
    PR-->>S: PorcaoReservada
    S->>S: grava COBRANDO
    S->>PG: cobrar (opossum + retry, chave estável)
    alt recusado / timeout
      PG-->>S: PagamentoRecusado
      S->>PR: liberar reserva (circuito próprio)
      S->>S: CANCELADO + PedidoCancelado
    else aprovado
      PG-->>S: PagamentoAprovado
      S->>S: grava CONFIRMANDO
      S->>PR: confirmar + enfileirar
      S->>S: CONCLUIDA + PedidoConfirmado
    end
  end
  S-. eventos via outbox/broker .-> R: projeção "meus pedidos"
```

### 5.2 Estado persistido e retomada (ADR-013)

`saga_pedido` guarda `pedido_id`, `correlation_id`, `estado`, `passo_atual`, `tentativas`, `payload`
(snapshot com comanda, itens, valor, `cobrancaAprovada`), `motivo` e timestamps. O checkpoint é
gravado **antes** de cada chamada a outro contexto. Estados: `INICIADA`, `RESERVANDO`, `COBRANDO`,
`CONFIRMANDO`, `CONCLUIDA`, `COMPENSANDO`, `COMPENSADA`, `FALHOU`, `AGUARDANDO`.

`retomarSagasPendentes()` roda no bootstrap e em `POST /api/saga/retomar` (RBAC `gestao`). Reexecuta
o passo com as mesmas chaves idempotentes; no máximo 3 retomadas; se a reserva expirou ou o circuito
do Pagamento continua aberto, compensa e termina em `COMPENSADA`. IDs de evento determinísticos
(`correlationId:tipo`) evitam duplicação na retomada.

`saga.execucoes`/`saga.etapas` continuam como **auditoria** legível em `GET /api/saga/execucoes`.

### 5.3 Cenários de falha com teste

Os três exigidos pela spec reduzida estão em
`src/server/__tests__/saga-cenarios-forcados.test.ts`:

1. sem vagas → pedido `CANCELADO`, nada cobrado;
2. pagamento recusado → reserva liberada, pedido `CANCELADO`;
3. mensagem duplicada entregue duas vezes → efeito aplicado uma única vez.

A suíte também cobre timeout com retry, falha da cozinha após pagamento e circuito aberto, pois
esses cenários já existiam na especificação ampliada e foram preservados como regressão.

---

## 6. Eventos, outbox e idempotência

**Envelope** (`src/server/readmodel/eventos.ts`): `eventId`, `eventType`, `occurredAt`, `correlationId`,
`aggregateId`, `version`, `context`, `payload`. A spec reduzida pede seis campos; os dois extras são
superset compatível (`version` para ordenação, `context` para procedência).

**Eventos usados:** `PedidoCriado`, `PorcaoReservada`, `ReservaFalhou`, `PagamentoAprovado`,
`PagamentoRecusado`, `ReservaLiberada`, `PedidoConfirmado`, `PedidoCancelado`
(+ `PagamentoEstornado` e eventos de preparo presentes por compatibilidade).

```mermaid
flowchart LR
  A[Caso de uso\ncomando] -->|mesma transação| B[(outbox)]
  B --> R[relay: publica no RabbitMQ\ne marca publicado_em]
  R --> E[(exchange ru.eventos\ntopic)]
  E --> Q[(fila ru.readmodel\n+ DLQ)]
  Q --> C[consumidor]\nC -->|INSERT processed_messages\n+ projeção, mesma transação| D[(readmodel.pedidos)]
```

- `gravarEventoNaOutbox(evento, client?)`: com `client`, a linha entra na transação do agregado
  (`src/server/readmodel/outbox.ts`).
- `drenarOutbox()` publica pendentes; se o broker está fora, a linha permanece e é publicada depois.
- `consumirEventoReadModel()` insere `(fila, event_id)` em `processed_messages` na mesma transação
  em que grava `readmodel.eventos` e atualiza `readmodel.pedidos`. Redelivery não duplica efeito.
- Topologia declarada em código (`topologia.ts`): `ru.eventos`, `ru.dlq`, `ru.readmodel`,
  `ru.readmodel.dlq`.

---

## 7. Read model (CQRS)

A tabela `readmodel.pedidos` é desnormalizada: em uma única linha estão `pedido_id`, `codigo`,
`usuario_id`, `status_pedido`, `status_pagamento`, `status_preparo`, `codigo_retirada`, `valor`,
`turno_id`, `motivo`, `atualizado_em`. Ela é alimentada **somente** pelo consumidor de eventos —
nenhum endpoint grava nela diretamente.

`GET /bff/meus-pedidos` chama `obterMeusPedidosBff()`, que agrega leitura do read model ao resultado
da consulta de saúde de Pagamento e Preparo. Resposta:

```json
{
  "pedidos": [{ "pedidoId": "cmd-104", "statusPedido": "CONFIRMADO",
                "statusPagamento": "APROVADO", "statusPreparo": "em_preparo" }],
  "degradado": false
}
```

`POST /api/bff/reconstruir` reaplica `readmodel.eventos` e reconstrói a projeção (RF-22 da spec
ampliada; preservado). Event Sourcing do saldo da carteira existe (ADR-015) mas está **fora do
checklist da spec reduzida** — foi mantido, não estendido.

---

## 8. Resiliência, degradação e observabilidade

### 8.1 Chamadas entre serviços

`src/server/clients/pagamento.ts` e `clients/preparo.ts` encapsulam as URLs, timeouts
(`PAGAMENTO_TIMEOUT_MS`/`PREPARO_TIMEOUT_MS`, padrão 2000 ms), `X-Correlation-Id` e circuitos
`opossum`. O cliente de estorno tem circuito separado para a compensação não ser suprimida pelo
circuito da cobrança. Sem URL configurada, as funções locais dos contextos são usadas (fallback).

**BFF** (`readmodel/bff.ts`): circuitos próprios `circuitoBffPagamento`/`circuitoBffPreparo` protegem
as consultas de saúde; retry de 2 tentativas com backoff; qualquer falha vira
`degradado: true` + `aviso`, HTTP 200 — nunca 500. Estados dos circuitos são observáveis nos testes.

### 8.2 Logs e rastreio

`src/server/db/observabilidade.ts`: middleware Express que gera/propaga `X-Correlation-Id`, grava logs
JSON com `service`, `level`, `correlationId`, `orderId`, `timestamp`, `mensagem`, `traceId`/`spanId`,
e envia spans ao Jaeger por OTLP/HTTP (`TRACING_ENABLED`). Na SAGA, o identificador vira `SAGA-####`
e acompanha a cobrança como `paymentAttemptId`.

`/health/ready` devolve 503 quando um contexto está degradado; `/health/live` ignora dependências.

### 8.3 Modo de falha injetável

`POST /admin/gateway/falha` persiste o modo em `gateway_falha_config` (tabela criada no init do
Pagamento); `GATEWAY_FALHA_MODE` define o valor inicial. Modos:

- `normal` — cobrança normal;
- `recusar` — `cobrarPedido` devolve recusa antes do débito (`statusPagamento: RECUSADO`), a SAGA
  libera a reserva e cancela o pedido;
- `timeout` — reutiliza a indisponibilidade transitória, exercita retry/circuit breaker e degrada
  o BFF; `/health/ready` passa a 503 no núcleo.

---

## 9. Implantação e configuração

```bash
docker compose up --build
docker compose ps          # todos os serviços healthy
curl -fsS http://127.0.0.1:3000/health/ready
```

`x-web-base` no Compose concentra build, `depends_on` (bancos, broker e Jaeger), healthcheck e
variáveis comuns. `PAGAMENTO_URL`/`PREPARO_URL` já vêm preenchidas no perfil `nucleo`; deixá-las
vazias em `npm run dev` ativa o fallback local. `.env.example` documenta todas as variáveis;
nenhum segredo é versionado — `SESSION_SECRET` no Compose é apenas valor de desenvolvimento.

Portas publicadas no host: 3000/3001/3002 (web), 5433/5434/5435 (Postgres), 5672 (AMQP),
15672 (RabbitMQ UI), 16686 (Jaeger UI), 4318 (OTLP/HTTP).

---

## 10. Testes e evidências

| Comando | O que prova | Último resultado |
|---|---|---|
| `npm run lint` | tipagem | ✅ |
| `npm test` | regras de domínio, SAGA, contratos, circuitos, idempotência | 133 aprovados / 19 SQL ignorados |
| `npm run test:pg` | SQL real (outbox, reserva concorrente, retomada, gateway) | 19/19 em bancos limpos |
| `npm run test:e2e` | fluxo HTTP observável (Playwright, porta 3100) | 13/13 |
| `npm run build` | bundle de produção | ✅ |
| `docker compose config -q` | topologia válida | ✅ |

**Isolamento de testes:** as `DATABASE_URL_*` devem ser exportadas **somente** para `test:pg` e
apontar para bancos limpos. Durante a revisão do BR-12, um teste SQL novo falhou em banco limpo por
não inicializar `saga_pedido`; foi corrigido no `beforeAll` e o orquestrador refez 19/19 em containers
novos. Essa é a evidência de que a suíte não depende da ordem dos arquivos.

Cobertura das regras de domínio (ADR-016): `contexts` ~79,84% de linhas e `saga` ~91,95%, acima do
gate de 70% configurado em `vitest.config.ts`.

---

## 11. Decisões arquiteturais (ADRs)

| ADR | Decisão | O que explicar na arguição |
|---|---|---|
| 0001/0002 | monólito modular primeiro; TypeScript/Express | fronteira provada antes de processo separado |
| 0003/0004 | BD por contexto; BFF único | ninguém lê tabela alheia; uma entrada para o cliente |
| 0005 | SAGA orquestrada (não coreografada) | fluxo explícito e testável no Pedido |
| 0006/0007 | idempotência/ledger; reserva antes da cobrança | não cobra quem não tem vaga |
| 0010 | RabbitMQ + outbox + *at-least-once* | nenhum evento se perde; duplicata sem efeito |
| 0011 | resiliência leve e correlation-id | degradação sem 500 |
| 0013 | estado retomável em `saga_pedido` | o que quebrou: auditoria não era retomada |
| 0017 | aliases da spec reduzida | cumprir o checklist sem quebrar o que já funcionava |
| 0018/0019 | extração HTTP + `opossum` | "≥2 serviços implantáveis" com biblioteca no BFF e no Núcleo→Pagamento |

Índice completo: `docs/adr/0000-registro-de-decisoes.md`. Decisões adiadas registradas: Event
Sourcing fora do checklist (ADR-008/015) e deploy em nuvem (ADR-016).

---

## 12. Limitações e fora de escopo (diga isso explicitamente)

- Os processos ainda carregam todos os contextos; a comunicação entre eles é HTTP **quando as URLs
  estão definidas** e em processo no desenvolvimento/testes (ADR-014/018).
- Nomes de banco no Compose são `pedido_db`/`pagamento_db`/`preparo_db`; a spec chama o primeiro de
  `db_nucleo` — é o mesmo papel, com nome diferente.
- A carteira `event-sourced` e o frontend legado existem da especificação ampliada, mas não fazem
  parte do checklist atual e não foram estendidos.
- Sem teste de carga, sem caos ao vivo, sem cobertura mínima obrigatória, sem feature flags, sem
  deploy em nuvem. SonarCloud é opcional (depende de secrets).
- A gravação do vídeo e a execução manual dos comandos Docker ainda dependem da equipe.

---

## 13. Guia rápido de arguição — "onde está cada coisa"

| Pergunta provável | Arquivo para abrir | Fala sugerida (uma linha) |
|---|---|---|
| Como o pedido é criado? | `src/server/routes/specMinima.ts` | "O alias traduz `comensalId` e devolve 202; o desfecho vai no read model." |
| Onde está a SAGA? | `src/server/saga/fazerPedidoSaga.ts` | "Quatro passos explícitos, checkpoint antes de cada chamada e compensação em cada falha." |
| E se o processo reiniciar? | `src/server/saga/sagaPedidoStore.ts` | "`retomarSagasPendentes()` lê `saga_pedido` e repete o passo com a mesma chave de idempotência." |
| Como não cobramos duas vezes? | `src/server/contexts/pagamento.ts`, `clients/pagamento.ts` | "`paymentAttemptId = correlationId` e a chave única em `pagamentos`." |
| Como o evento não se perde? | `src/server/readmodel/outbox.ts` | "Outbox na transação do dado; relay publica quando o broker volta." |
| Por que a duplicata não duplica efeito? | `src/server/readmodel/consumidor.ts` | "`processed_messages(fila, event_id)` gravada com a projeção." |
| De onde vem "meus pedidos"? | `src/server/readmodel/bff.ts`, `projecao.ts` | "Uma tabela desnormalizada alimentada só por eventos." |
| Como o BFF sobrevive ao Pagamento fora? | `src/server/readmodel/bff.ts`, `clients/*.ts` | "Circuito `opossum`, retry e resposta 200 com `degradado: true`." |
| Onde está o correlation-id? | `src/server/db/observabilidade.ts` | "Middleware gera/propaga e grava em toda linha de log e span." |
| Como os serviços são separados? | `src/server/http/app.ts`, `services/*.ts`, `docker-compose.yml` | "Cada perfil monta só suas rotas; Núcleo chama Pagamento/Preparo por HTTP." |
| Como subir? | README + `docker-compose.yml` | "`docker compose up --build`; três web, três bancos, broker e Jaeger." |

**Regra da apresentação:** cada integrante narra ao menos dois blocos do vídeo e deve conseguir
explicar qualquer linha dos arquivos acima. Se uma decisão não estiver neste documento, ela não foi
tomada — consulte os ADRs antes de responder.
