# RU Digital — Restaurante Universitário

[![CI](https://github.com/guilhermesemog/gcc267-2026-02-trabalho-final/actions/workflows/ci.yml/badge.svg)](https://github.com/guilhermesemog/gcc267-2026-02-trabalho-final/actions/workflows/ci.yml)

Projeto da disciplina **GCC267 — Projeto Integrador I** (DCC/UFLA, 2026/2, Turma 14A).
Domínio: **D6 — Restaurante Universitário**.

## O que é

Plataforma web que integra as três frentes da operação de um restaurante universitário:

- **Pedido** — cardápio fixo diário publicado no sistema, gestão de refeições (cadastro, edição, remoção e disponibilidade) e montagem da comanda.
- **Pagamento** — carteira digital por usuário, com histórico de recargas, débitos de pedidos, estornos automáticos por compensação e simulação de indisponibilidade para testes.
- **Preparo** — fila de produção da cozinha com tela dedicada de detalhes do pedido e progressão controlada de status (`recebido` → `em_preparo` → `pronto` → `retirado`).

Veja também a visão original do produto em [`docs/visao-produto.md`](docs/visao-produto.md).

## Stack

| Camada | Tecnologia | Detalhes |
|---|---|---|
| Backend | Node.js 22+, TypeScript (`tsx`), Express 4 | API REST e entry points por perfil em `services/` |
| Frontend | React 19, Vite 6, Tailwind CSS 4, `lucide-react` | build estático em `dist/`, servido pelo Express |
| Bancos | PostgreSQL 16 (driver `pg`) | três instâncias isoladas (*Database per Service*); fallback em memória sem `DATABASE_URL_*` |
| Mensageria | RabbitMQ 3 (`amqplib`) | exchange `ru.eventos`, outbox transacional e DLQ; `InMemoryBus` sem `RABBITMQ_URL` |
| Resiliência | `opossum` 10 | circuit breaker e retry nas chamadas HTTP entre serviços |
| Observabilidade | Jaeger all-in-one 1.60 | spans OTLP/HTTP via `fetch` (sem SDK) e logs com `correlationId` |
| Testes | Vitest 3, Playwright 1 | unitários/integração e E2E na porta 3100 |
| Orquestração | Docker Compose v2 | três serviços web, três PostgreSQL, RabbitMQ e Jaeger |

As versões efetivas estão fixadas em `package.json`, `Dockerfile` e `docker-compose.yml`.

## Estado atual do sistema

O sistema encontra-se funcional de ponta a ponta como um monólito modular em **TypeScript (Node.js + Express + React/Vite/Tailwind CSS)** com **bancos de dados isolados por contexto delimitado (*Database per Service*)**:

- **Autenticação e controle de acesso por perfil (RBAC no servidor)**:
  - Sessões autenticadas via token `Authorization: Bearer` assinado (`HMAC-SHA256`) e senhas com hash `scrypt` + salt por usuário.
  - Três ambientes separados por login (cada conta acessa exclusivamente as rotas e telas do seu perfil):
    - **Aluno** (`aluno`): consulta do cardápio, montagem da comanda, envio de pedidos via SAGA, acompanhamento em tempo real dos próprios pedidos e carteira digital com recarga e extrato.
    - **Cozinha** (`cozinha`): fila de pedidos pagos, tela dedicada de detalhes de cada pedido e avanço controlado de status de preparo, além de visualização do cardápio do turno.
    - **Gestão** (`gestao`): cadastro, edição, remoção e controle de disponibilidade dos itens do cardápio diário, visualização das comandas, auditoria das execuções da SAGA e chave para simular indisponibilidade do serviço de Pagamento.
  - Suporte a **Primeiro acesso** (definição de senha inicial na primeira entrada), autocadastro de novas contas de aluno e configuração opcional de senhas de ambiente (`COZINHA_PASSCODE` e `GESTOR_PASSCODE`).
- **Orquestração SAGA (*Fazer Pedido*) com compensação e `correlationId`**:
  1. **Pedido**: valida itens, quantidades e disponibilidade e registra a comanda como `PENDENTE`.
  2. **Pagamento**: realiza o débito atômico na carteira do usuário. Se houver saldo insuficiente (`HTTP 422`) ou indisponibilidade do serviço (`HTTP 503`), a SAGA compensa automaticamente cancelando a comanda (`CANCELADO_COMPENSADO`) sem enviar o pedido para a cozinha.
  3. **Preparo**: enfileira o pedido na cozinha e confirma a comanda (`CONFIRMADO`). Caso a etapa de preparo falhe após o débito, a SAGA executa compensação dupla: estorna o valor na carteira (`ESTORNO_COMPENSACAO`) e cancela a comanda.
 4. **Retomada (ADR-013)**: `saga_pedido` persiste estado, passo e tentativas antes de cada chamada a outro contexto; execuções não terminais são retomadas no bootstrap e por `POST /api/saga/retomar` (somente gestão), com no máximo 3 retomadas e sem duplicar cobrança, reserva ou eventos.
- **Tratamento de erros e integridade de estado**:
  - As rotas retornam códigos HTTP semânticos (`400`, `401`, `403`, `404`, `409`, `422`, `503`) com mensagens claras e detalhamento no frontend.
  - Operações com falha não alteram indevidamente saldos, cardápio, fila de preparo ou rascunho da comanda do aluno (incluindo preservação do carrinho e da mensagem de erro em caso de saldo insuficiente).
- **Persistência dupla (PostgreSQL + fallback em memória)**:
  - Quando configurado (padrão no Docker Compose), cada contexto utiliza sua própria instância PostgreSQL (`Database per Service`), com criação automática de tabelas e carga inicial idempotente na subida do servidor.
  - Quando executado localmente sem variáveis de banco de dados, opera com armazenamento isolado em memória RAM por contexto.
- **Turnos e reserva de porções (RF-17/RF-18)**: capacidade por turno, reserva idempotente por pedido, expiração de 10 min para reservas não pagas e liberação automática nas compensações. A SAGA reserva a porção **antes** de cobrar; sem vagas, a comanda vai para `FALHOU` e nada é debitado.
- **Idempotência e ledger (RF-15/RF-16)**: cobrança e estorno registrados por `orderId + paymentAttemptId`, com chave única no banco; ledger append-only de créditos, débitos e estornos. No D6/ADR-015 ele é o event store da carteira: o saldo é derivado de snapshot (a cada 10 eventos) + eventos posteriores e pode ser recalculado por replay.
- **Read model CQRS (RF-21/RF-22)**: projeção desnormalizada `readmodel.pedidos` em uma consulta só (pedido + pagamento + preparo), reconstruível por replay a partir de `readmodel.eventos`.
- **Mensageria D4 (ADR-010)**: RabbitMQ com exchange `topic` (`ru.eventos`), fila própria (`ru.readmodel`) e DLQ (`ru.readmodel.dlq`) declaradas em código; eventos gravados em `outbox` na mesma transação do agregado, relay com retry e consumidor idempotente por `processed_messages(fila, event_id)` (entrega *at-least-once*, efeito único). Sem `RABBITMQ_URL`, o sistema usa `InMemoryBus` — `npm test` e E2E não exigem broker.

## Contextos, serviços e bancos

| Serviço / Contexto | Responsabilidade | Banco PostgreSQL |
|---|---|---|
| `pedido` | Cardápio do dia, comandas, orquestração SAGA (`saga.*`) e contas/sessões (`auth.*`) | `postgres-pedido` (`pedido_db`) |
| `pagamento` | Carteira digital, extrato, débito/estorno atômico e simulação de falha | `postgres-pagamento` (`pagamento_db`) |
| `preparo` | Fila de produção, detalhes e transições de status na cozinha | `postgres-preparo` (`preparo_db`) |

## Como rodar

### Comece aqui: fluxo feliz e falha injetada (spec reduzida)

Não é preciso login nem segredo: os caminhos da spec reduzida aceitam `comensalId` no cabeçalho.
Com o Compose no ar (`docker compose up --build`, detalhes abaixo), rode em sequência:

```bash
# 1. gateway normal + pedido (202) + desfecho no read model + fila da cozinha
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
curl -i -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/cozinha/fila

# 2. falha injetada (sem débito): a SAGA libera a reserva e cancela o pedido
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"recusar"}'
curl -i -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
# esperado: statusPedido CANCELADO, statusPagamento RECUSADO, statusPreparo liberado

# 3. restaurar
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
```

A resposta do `POST /pedidos` é sempre `202 { "pedidoId": "..." }`; o desfecho é consultado em
`/bff/meus-pedidos`. Para ver a compensação nos logs (eventos `PagamentoRecusado`,
`ReservaLiberada`, `PedidoCancelado` com o mesmo `correlationId`), deixe
`docker compose logs -f web-nucleo web-pagamento web-preparo` aberto. O mapa completo entre os
caminhos novos e os legados está na seção "Contratos mínimos da spec reduzida", mais abaixo.

A apresentação final é em vídeo (sem caos ao vivo nem teste de carga): o
[roteiro de gravação](docs/videos/roteiro.md) cobre os sete blocos da Seção 9 da spec, incluindo
`docker stop pagamento` (com o nome real do contêiner no Compose), circuito aberto e o teste de
mensagem duplicada. O aprofundamento manual de resiliência segue em
[`docs/caos/roteiro.md`](docs/caos/roteiro.md).

### Opção 1: Sistema completo com Docker Compose (recomendado)

Pré-condições:

- Docker com o plugin Compose v2 (`docker compose version`);
- portas livres no host: `3000`–`3002` (web), `5433`–`5435` (PostgreSQL), `5672`/`15672` (RabbitMQ) e `4318`/`16686` (Jaeger);
- opcionalmente, copie `.env.example` para `.env` para ajustar portas/credenciais. Sem `.env`, os valores padrão do `docker-compose.yml` já são suficientes.

Da raiz do repositório:

```bash
docker compose up --build
```

O `--build` garante que as três imagens web sejam reconstruídas a partir do `Dockerfile` local
(use `docker compose up` nas subidas seguintes, se nada no código tiver mudado). Para derrubar
tudo mantendo os volumes dos bancos: `docker compose down`; para incluir os volumes:
`docker compose down -v` (apaga os dados locais).

Todos os serviços já possuem valores padrão configurados no `docker-compose.yml` para subir os três serviços web (um por perfil) e os três bancos PostgreSQL sem configuração manual prévia:

- **Núcleo (`web-nucleo`, perfil `nucleo`)**: `http://localhost:3000` — cardápio/pedidos, BFF e SAGA
- **Pagamento (`web-pagamento`, perfil `pagamento`)**: `http://localhost:3001` — carteira, recarga e simulação de falha
- **Preparo (`web-preparo`, perfil `preparo`)**: `http://localhost:3002` — turnos, fila e retirada
- **Healthcheck da API**: `/api/health`, `/health/live` e `/health/ready` em cada um dos três serviços
- **PostgreSQL `pedido`** (`pedido_db`, usuário `ru_pedido`): porta `5433`
- **PostgreSQL `pagamento`** (`pagamento_db`, usuário `ru_pagamento`): porta `5434`
- **PostgreSQL `preparo`** (`preparo_db`, usuário `ru_preparo`): porta `5435`
- **RabbitMQ** (`guest`/`guest`): AMQP na porta `5672` e painel de gestão em `http://localhost:15672`
- **Jaeger all-in-one**: coletor OTLP/HTTP na porta `4318` e UI em `http://localhost:16686`

#### Override de portas

Todas as portas publicadas são variáveis do Compose (valores padrão entre parênteses). Para
subir em outras portas, exporte as variáveis na mesma linha do comando ou copie `.env.example`
para `.env` e ajuste lá (o `.env` é ignorado pelo Git; **nunca versionar credenciais**):

```bash
PORT=4100 PORT_PAGAMENTO=4101 PORT_PREPARO=4102 \
PEDIDO_DB_PORT=15433 PAGAMENTO_DB_PORT=15434 PREPARO_DB_PORT=15435 \
RABBITMQ_PORT=15672 RABBITMQ_MANAGEMENT_PORT=15673 \
JAEGER_UI_PORT=16687 JAEGER_OTLP_HTTP_PORT=4319 \
docker compose up --build
```

Variáveis disponíveis: `PORT` (3000), `PORT_PAGAMENTO` (3001), `PORT_PREPARO` (3002),
`PEDIDO_DB_PORT` (5433), `PAGAMENTO_DB_PORT` (5434), `PREPARO_DB_PORT` (5435),
`RABBITMQ_PORT` (5672), `RABBITMQ_MANAGEMENT_PORT` (15672), `JAEGER_UI_PORT` (16686) e
`JAEGER_OTLP_HTTP_PORT` (4318). Internamente os contêineres continuam nas portas 3000/5432;
somente a publicação no host muda.

#### Health checks e verificação da subida

O Compose espera os bancos e o RabbitMQ ficarem saudáveis antes de iniciar os serviços web, e
cada contêiner web tem seu próprio healthcheck (`/api/health`). Para conferir:

```bash
docker compose ps                                  # todos os serviços "healthy"
curl -fsS http://127.0.0.1:3000/health/live        # liveness (não consulta dependências)
curl -fsS http://127.0.0.1:3000/health/ready       # readiness por contexto; 503 se degradado
curl -fsS http://127.0.0.1:3000/api/health         # contrato legado (compatibilidade)
curl -fsS http://127.0.0.1:3001/health/ready       # perfil pagamento
curl -fsS http://127.0.0.1:3002/health/ready       # perfil preparo
```

Na primeira execução, o servidor cria automaticamente os schemas/tabelas e insere o cardápio, contas iniciais, carteiras, pedidos e execuções SAGA de exemplo.

> **Solução de problemas:** se um `npm run dev` antigo estiver ocupando a porta `3000`, encerre-o (ou ajuste `PORT`) antes de subir o Compose. Como os três processos web inicializam os contextos ao mesmo tempo, uma primeira subida pode registrar `duplicate key ... pg_type_typname_nsp_index` no log de um deles; o contêiner reinicia sozinho e conclui a inicialização. Se o `web-nucleo` ficar preso esperando a saúde dos demais, rode `docker compose up -d` novamente.

### Opção 2: Execução local com Node.js (sem Docker)

Requer **Node.js 22+**:

```bash
npm install
npm run dev
```

Acesse `http://localhost:3000`. Sem variáveis de banco configuradas, o servidor inicia em modo em memória; caso queira conectar a instâncias PostgreSQL locais, copie `.env.example` para `.env` e preencha as credenciais/URLs desejadas.

### Perfis de serviço e contratos (D3 / BR-06 / ADR-014)

- `SERVICE_ROLE` seleciona o perfil do processo: `nucleo` (padrão em desenvolvimento), `pagamento` ou `preparo`. Valores desconhecidos impedem a subida. Por compatibilidade com as suítes atuais, `nucleo` é o **monólito completo** (todas as rotas, incluindo BFF e SAGA) e serve a interface web; os perfis `pagamento` e `preparo` expõem **somente as rotas do seu contexto** e os health checks. Rotas `/api/*` de outros contextos retornam `404` JSON, inclusive em produção.
- Para desenvolvimento local há entry points explícitos: `npx tsx services/nucleo.ts`, `npx tsx services/pagamento.ts` e `npx tsx services/preparo.ts` (use `PORT=3001`/`PORT=3002` para os dois últimos). No Compose, o perfil é escolhido por `SERVICE_ROLE` em cada serviço web.
- Para subir somente um perfil com suas dependências: `docker compose up --build web-nucleo`, `docker compose up --build web-pagamento` ou `docker compose up --build web-preparo`. Cada contêiner expõe apenas as rotas do seu contexto (além dos health checks); as rotas `/api/*` dos demais contextos respondem `404` JSON.
- Contratos OpenAPI 3 em JSON: [`contracts/nucleo.json`](contracts/nucleo.json), [`contracts/pagamento.json`](contracts/pagamento.json), [`contracts/preparo.json`](contracts/preparo.json) e [`contracts/bff.json`](contracts/bff.json). São lidos com `JSON.parse` (nenhuma dependência nova) e validados por `src/server/__tests__/contratos-perfis.test.ts`, que sobe os três perfis em portas efêmeras e compara status/campos das respostas reais obtidas com `fetch` contra o contrato.
- A autenticação é servida pelo núcleo; os demais perfis validam o mesmo token. Por isso os três contêineres devem compartilhar `SESSION_SECRET` e o PostgreSQL do contexto `pedido` (o Compose já define um valor de desenvolvimento). Em produção, configure um segredo forte.
- **Limitação (ADR-014/ADR-018):** os contextos permanecem carregados em todos os processos. Com `PAGAMENTO_URL` e `PREPARO_URL` definidas (padrão no Compose), a SAGA **cobra/estorna/consulta perfis** no `web-pagamento` e **reserva/libera/confirma/enfileira/consulta a fila** no `web-preparo` por HTTP; sem as variáveis, usa as funções em processo para manter o desenvolvimento e as suítes atuais simples. Consultas fora da SAGA (painel de turno e cancelamento pelo comensal) ainda usam o contexto local. Os bancos continuam visíveis por variáveis de ambiente em todos os perfis, então a extração é progressiva, não um isolamento total de dados.
- API interna do Pagamento (ADR-018): `POST /internal/pagamento/cobrar`, `POST /internal/pagamento/estornar` e `GET /internal/pagamento/perfil/:usuarioId`, documentadas em `contracts/pagamento.json`. São rotas de serviço para serviço, sem sessão de usuário (autenticação está fora da spec); por compatibilidade com o modo fallback elas também são montadas no núcleo local. Em produção, mantenha as portas dos serviços em rede interna/protegida.
- API interna do Preparo (ADR-018/BR-12): `POST /internal/preparo/reservar`, `POST /internal/preparo/liberar`, `POST /internal/preparo/confirmar`, `GET /internal/preparo/reserva/:pedidoId`, `POST /internal/preparo/enfileirar` e `GET /internal/preparo/fila`, documentadas em `contracts/preparo.json`. O alias `/cozinha/fila` da spec reduzida também é servido pelo `web-preparo`. `pedidoId` é a chave de idempotência; capacidade e eventos via outbox permanecem no contexto.

### Variáveis de ambiente e acesso inicial

- `PORT` (padrão `3000`), `PORT_PAGAMENTO` (padrão `3001`) e `PORT_PREPARO` (padrão `3002`), `SERVICE_ROLE` (padrão `nucleo`) e `NODE_ENV` (padrão `development` localmente / `production` no Docker).
- `COZINHA_PASSCODE` e `GESTOR_PASSCODE` (opcionais): quando vazias, as contas operacionais (`cozinha@ru.ufla.br` e `gestor@ru.ufla.br`) permitem definir a senha diretamente na tela de login via **Primeiro acesso**; quando preenchidas, passam a exigir a senha configurada no ambiente.
- `DATABASE_URL_PEDIDO`, `DATABASE_URL_PAGAMENTO`, `DATABASE_URL_PREPARO` (ou variáveis individuais `*_DB_HOST`, `*_DB_PORT`, `*_DB_NAME`, `*_DB_USER`, `*_DB_PASSWORD`).
- `PAGAMENTO_URL` (opcional): URL base do `web-pagamento` vista pelo Núcleo, por exemplo `http://web-pagamento:3000` no Compose ou `http://127.0.0.1:3001` localmente. Vazia, o Núcleo usa o contexto local. `PAGAMENTO_TIMEOUT_MS` (padrão `2000`) limita cada chamada HTTP; o `X-Correlation-Id` e `paymentAttemptId` são preservados.
- `PREPARO_URL` (opcional): URL base do `web-preparo` vista pelo Núcleo/BFF, por exemplo `http://web-preparo:3000` no Compose ou `http://127.0.0.1:3002` localmente. Vazia, o Núcleo usa o contexto local. `PREPARO_TIMEOUT_MS` (padrão `2000`) limita cada chamada HTTP; `X-Correlation-Id` e `pedidoId` são preservados.
- `SESSION_SECRET` (opcional): chave para assinatura dos tokens de sessão; se omitida, é gerada automaticamente em memória na inicialização.
- `RABBITMQ_URL` (opcional): URL AMQP do broker (ex.: `amqp://guest:guest@rabbitmq:5672`). Definida pelo Compose; vazia/local sem configurar, o barramento é em processo (`InMemoryBus`).
- `TRACING_ENABLED` (padrão `false` fora do Compose; `true` no Compose): habilita o envio de spans ao Jaeger via OTLP/HTTP com `fetch`, sem SDK.
- `OTEL_EXPORTER_OTLP_ENDPOINT` (padrão `http://127.0.0.1:4318`; `http://jaeger:4318` no Compose): endpoint do coletor. Logs e spans compartilham o mesmo `correlationId`.

### Scripts úteis

- `npm run dev` — inicia o servidor Express com Vite em modo desenvolvimento.
- `npm run lint` — executa verificação de tipos TypeScript (`tsc --noEmit`).
- `npm run build` — gera o build de produção do frontend em `dist/`.
- `npm start` — inicia o servidor em modo produção servindo `dist/`.
- `npm test` — suíte de testes (caracterização + contratos/perfis com `fetch` + idempotência/ledger + reservas + mensageria/outbox com broker simulado; os testes de PostgreSQL ficam ignorados sem as variáveis de banco).
- `npm run test:coverage` — mesma suíte com `@vitest/coverage-v8`, relatório em `coverage/` (texto, HTML e LCOV) e gate de **70%** em `src/server/contexts/**` e `src/server/saga/**` (ADR-016/RNF-08). Os adaptadores PostgreSQL são exercitados com pool simulado, então o comando não depende de banco, rede ou credenciais.
- `npm run test:pg` — testes de integração contra os PostgreSQL do Compose (executados em série para evitar corrida de DDL). Requer `DATABASE_URL_PEDIDO`, `DATABASE_URL_PAGAMENTO` e `DATABASE_URL_PREPARO`.
- `npm run test:e2e` — testes ponta a ponta no navegador (Playwright). Sobem automaticamente uma instância própria em `http://127.0.0.1:3100`, sem interferir na instância de desenvolvimento da porta 3000.

Os E2E cobrem: primeiro acesso e login, sessão sobrevive a recarregar a página (regressão corrigida), pedido do aluno com código de retirada, compensação por indisponibilidade do Pagamento, avanço de status na cozinha, retirada duplicada, replay do read model e idempotência da API interna de cobrança/estorno (BR-11).

> **Correção de bug:** a sessão agora fica no `sessionStorage` e é restaurada via `/api/auth/me` no carregamento. Além disso, o Vite não recarrega a página quando arquivos de servidor/testes/documentação são editados — isso evitava o "refresh constante" que impedia o login durante o desenvolvimento.

### Resiliência e observabilidade (D7 / ADR-011)

- `GET /health/live` — liveness do processo (não consulta dependências).
- `GET /health/ready` — readiness por contexto (`pedido`, `pagamento`, `preparo`): devolve `503` se algum contexto estiver degradado, incluindo falha simulada de Pagamento ou circuito aberto. `GET /api/health` segue compatível.
- Logs JSON no stdout com `service`, `level`, `correlationId`, `orderId` (além de `traceId`/`spanId` quando disponíveis). Toda requisição responde com o header `x-correlation-id`; eventos de domínio e degradações do BFF usam o mesmo identificador.
- Chamadas ao Pagamento têm timeout de 2 s (`PAGAMENTO_TIMEOUT_MS`), até 3 tentativas com backoff+jitter **apenas em falha transitória** e circuit breaker que abre após 5 falhas consecutivas, fica aberto por 30 s e permite uma chamada em meio-aberto. O `paymentAttemptId` estável garante que retry não duplica cobrança.
- **BR-11/ADR-019:** no modo HTTP, o circuit breaker é `opossum` (`opossum@10`), com estados observáveis em `circuitoPagamentoHttp` e `circuitoEstornoHttp`; o estorno tem circuito próprio para não ser suprimido pelo circuito da cobrança. Sem `PAGAMENTO_URL`, continua valendo o módulo interno (`src/server/db/resiliencia.ts`). Testes: `src/server/__tests__/pagamento-http.test.ts` e `pagamento-opossum.test.ts`.
- **BR-12/ADR-019:** o mesmo padrão protege o Núcleo → Preparo: `circuitoPreparoHttp` (reserva/confirmação/enfileiramento), `circuitoLiberacaoPreparoHttp` (compensação) e `circuitoFilaHttp` (`/cozinha/fila`). Reserva e liberação têm retry apenas por serem idempotentes por `pedidoId`; enfileirar não tem retry. Testes: `src/server/__tests__/preparo-http.test.ts`, `preparo-opossum.test.ts` e `postgres-preparo-http.test.ts`.
- **BR-13/ADR-019:** as consultas do BFF aos serviços também usam `opossum`: `circuitoBffPagamento` (GET `/internal/pagamento/perfil/:usuarioId`) e `circuitoBffPreparo` (GET `/internal/preparo/fila`), com timeout/retry explícitos e `X-Correlation-Id` preservado. Sem as URLs, permanece o fallback em processo. Com Pagamento ou Preparo fora, o BFF responde `200` com `degradado: true` e aviso, nunca `500`. Teste: `src/server/__tests__/bff-opossum.test.ts`.
- Com Pagamento indisponível, a SAGA compensa (libera reserva e cancela comanda) e o BFF responde `200` com `degradado: true` e `aviso`, nunca `500`.
- Para ver o trace de uma saga completa, faça um pedido e abra `http://localhost:16686`, selecionando o serviço `ru-digital`; os spans `saga.fazer-pedido` e `pagamento.cobrarPedido` compartilham o `traceId` da requisição.
- Roteiro de caos e verificação manual: [`docs/caos/roteiro.md`](docs/caos/roteiro.md).

#### Roteiro do caos (resumo operacional)

1. Suba com `docker compose up --build` e confirme `curl -fsS http://127.0.0.1:3000/health/ready`.
2. No painel de **Gestão → Comandas & SAGA**, acione *Simular indisponibilidade* (ou use o `curl` do roteiro completo com um token de gestor). Serviços externos são simulados: nenhuma credencial real é usada.
3. Como aluno, faça um pedido: a SAGA compensa (reserva liberada + comanda cancelada), o BFF responde `200` com `degradado: true` e `/health/ready` passa a `503` para `pagamento`.
4. Observe os logs estruturados (`correlationId`/`orderId`), o header `x-correlation-id` e o trace `saga.fazer-pedido` no Jaeger (`http://localhost:16686`).
5. Restaure a simulação pelo painel (ou `{"indisponivel":false}`) e confirme `/health/ready` de volta a `200`. O passo a passo com comandos e resultados esperados está em [`docs/caos/roteiro.md`](docs/caos/roteiro.md).

### Testes de integração com PostgreSQL

```bash
docker compose up -d postgres-pedido postgres-pagamento postgres-preparo
DATABASE_URL_PEDIDO='postgresql://ru_pedido:ru_pedido_dev@127.0.0.1:5433/pedido_db' \
DATABASE_URL_PAGAMENTO='postgresql://ru_pagamento:ru_pagamento_dev@127.0.0.1:5434/pagamento_db' \
DATABASE_URL_PREPARO='postgresql://ru_preparo:ru_preparo_dev@127.0.0.1:5435/preparo_db' \
npm run test:pg
```

A suíte cobre: cobrança/estorno idempotentes (inclusive 3 chamadas concorrentes), 200 reservas simultâneas para 150 vagas sem estourar a capacidade, CQRS/replay e a outbox transacional (rollback não deixa resíduo; evento retido com broker fora do ar é publicado ao voltar).

Endpoints adicionais:

- `GET /api/preparo/turnos?data=&refeicao=` — turnos com vagas disponíveis.
- `POST /api/preparo/turnos` (perfil `gestao`) — cria turno com capacidade.
- `POST /api/saga/fazer-pedido` aceita `turnoId` opcional; sem ele, a SAGA usa o primeiro turno com vagas.
- `POST /api/pedido/comandas/:id/cancelar` (perfil `aluno`) — cancela com estorno e liberação da reserva, respeitando o prazo de 15 min antes do turno.
- `POST /api/preparo/balcao/retirada` (perfil `cozinha`) — valida o código único de retirada e impede retirada duplicada. O código aparece na tela de preparo do pedido.
- `GET /api/bff/meus-pedidos` (perfil `aluno`) e `GET /api/bff/painel-turno/:turnoId` (perfis `cozinha`/`gestao`) — consulta agregada do read model.
- `POST /api/bff/reconstruir` (perfil `gestao`) — limpa a projeção e reconstrói todos os pedidos a partir dos eventos; responde quantos eventos foram processados.
- `POST /api/pagamento/carteira/:usuarioId/reconstruir` (perfil `gestao`, montado por `registrarRotasPagamento()` nos entry points de produção `services/nucleo.ts` e `services/pagamento.ts`) — recalcula o saldo da carteira do zero pelo ledger e regrava o snapshot, sem alterar o extrato (ADR-015).

### Cardápio por data/refeição e preço por categoria (BR-02 / ADR-012)

- `GET /api/pedido/cardapio?data=AAAA-MM-DD&refeicao=almoço|jantar` — itens do cardápio da data/refeição. Sem filtro, devolve o cardápio de hoje (almoço), contrato usado pela interface atual.
- `GET /api/pedido/cardapio/pratos` e `POST /api/pedido/cardapio/pratos` (perfil `gestao`) — lista e cadastra pratos (nome, descrição, tipo e calorias).
- `POST /api/pedido/cardapio/montar` (perfil `gestao`) — monta/remonta o cardápio de uma data+refeição com uma lista de pratos e preços explícitos por categoria: `precos: { ALUNO, SERVIDOR, VISITANTE }`. Valores ausentes são permitidos, mas recusam pedidos da categoria correspondente.
- `POST /api/saga/fazer-pedido` aceita `data` e `refeicao` opcionais para escolher o cardápio que precifica os itens; sem eles, usa o cardápio do dia ou o da data/refeição do `turnoId`.
- A categoria do comensal é derivada do `vinculo` (case-insensitive): `Discente` → `ALUNO`, `Docente`/`Técnico` → `SERVIDOR`, demais → `VISITANTE`. O Pedido calcula o valor e envia apenas o total ao Pagamento.
- Sem preço para a categoria, item fora da data/refeição ou item indisponível, o pedido é recusado (`PRECO_NAO_CADASTRADO`, `ITEM_FORA_DO_CARDAPIO`, `ITEM_INDISPONIVEL`) antes de criar comanda, reservar porção ou cobrar.

### Contratos mínimos da spec reduzida — nova x legada (BR-10 / ADR-017)

Os quatro caminhos exigidos pela [spec reduzida](docs/escopo-reduzido-oficial.md) são **aliases** das operações já existentes, sem autenticação e sem substituir as rotas `/api/...`. Todos estão no perfil núcleo (entrada única); o de falha também está no perfil pagamento.

| Nova (spec) | Legada (compatibilidade) | Comportamento |
|---|---|---|
| `POST /pedidos` | `POST /api/saga/fazer-pedido` | `202 { "pedidoId": "..." }`; usa um prato fixo de seed e o preço do cardápio/categoria do comensal. O desfecho da SAGA é consultado depois. |
| `GET /bff/meus-pedidos` | `GET /api/bff/meus-pedidos` | Mesma leitura agregada (CQRS), inclusive degradação controlada. |
| `GET /cozinha/fila` | `GET /api/preparo/fila` | Mesma fila de pedidos confirmados da cozinha. |
| `POST /admin/gateway/falha` | `POST /api/pagamento/simulacao-falha` | `normal`/`recusar`/`timeout` no corpo (`{ "modo": "recusar" }`); a flag booleana antiga continua valendo como alias. |

Autenticação está fora do escopo novo: envie `comensalId` no cabeçalho. Sem esse cabeçalho, vale a sessão JWT legada, se houver, ou o comensal de seed `aluno-01`. Modos de falha:

- `normal` — cobrança normal.
- `recusar` — pagamento recusado sem débito: a SAGA libera a reserva e cancela o pedido (`CANCELADO` no read model), sem estorno.
- `timeout` — falha transitória com retry/circuit breaker; o BFF responde `degradado: true` em vez de 500 e `/health/ready` fica `503`.

O modo inicial também pode vir de `GATEWAY_FALHA_MODE` em `.env.example`; a rota administrativa sobrescreve esse valor. Exemplo mínimo com `curl` (sem token):

```bash
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
curl -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/cozinha/fila
```

Para ver a compensação: rode o vídeo/roteiro com `{"modo":"recusar"}` antes do `POST /pedidos`; o read model passa a mostrar `statusPedido: CANCELADO`, `statusPagamento: RECUSADO` e `statusPreparo: liberado`, e a carteira permanece intacta. Restaure com `{"modo":"normal"}`.

## Qualidade, segredos e deploy (D8)

A entrega final é o [vídeo de apresentação](docs/videos/roteiro.md), com os sete blocos da Seção 9
da spec: falha injetada com `recusar`, SAGA compensando, BFF degradado com circuito aberto e teste
de mensagem duplicada. Não há caos ao vivo nem teste de carga; todo o simulacro é local e usa
apenas serviços e credenciais de desenvolvimento. O `.env.example` lista todas as variáveis do
Compose (portas, bancos, broker, URLs `PAGAMENTO_URL`/`PREPARO_URL`, timeouts e modo do gateway).

O badge no topo aponta para o workflow [`.github/workflows/ci.yml`](.github/workflows/ci.yml).
Em cada push/PR para `main` a CI executa, na ordem: verificação da documentação obrigatória,
`npm run lint`, `npm test`, `npm run test:coverage` (gate de 70% nas regras de domínio, com
relatório publicado como artefato), `npm run test:pg` (três PostgreSQL isolados), `npm run build`
e `npm run test:e2e` (Playwright na porta 3100). Um job independente roda o **gitleaks** via
GitHub Action oficial para detectar segredos versionados.

O job do **SonarCloud** é opcional: ele só executa a análise quando os GitHub Secrets
`SONAR_TOKEN` e `SONAR_ORGANIZATION` estão configurados; sem eles, emite um aviso e é ignorado.
Nenhum token, `.env` ou credencial é versionado — a ativação depende de decisão humana
([ADR-016](docs/adr/0016-qualidade-ci-e-deploy.md)). O deploy em provedor externo também fica
pendente de escolha de conta/provedor; a forma reproduzível de operar o sistema hoje é o
`docker compose up --build` documentado acima.

## Estrutura do projeto

- `server.ts` — entry point padrão da API REST (usa `SERVICE_ROLE`, padrão `nucleo`). Fábrica do app e bootstrap em `src/server/http/app.ts`.
- `services/` — entry points explícitos por perfil (`nucleo.ts`, `pagamento.ts`, `preparo.ts`).
- `src/server/routes/` e `src/server/http/` — fábricas de rotas por contexto e middlewares/validação compartilhados.
- `contracts/` — contratos OpenAPI 3 em JSON, um por serviço (inclui BFF).
- `src/server/contexts/` — contextos delimitados `pedido`, `pagamento` e `preparo`.
- `src/server/saga/fazerPedidoSaga.ts` — orquestrador SAGA com compensação.
- `src/server/auth/authContext.ts` — gestão de contas, hashes `scrypt` e sessões `HMAC-SHA256`.
- `src/server/db/` — padrões de ambiente, pools isolados do PostgreSQL, resiliência (`resiliencia.ts`) e observabilidade (`observabilidade.ts`).
- `src/server/readmodel/bff.ts` — consultas agregadas com degradação controlada (D7).
- `src/components/` — interfaces separadas por perfil (`LoginView`, `CardapioPedidoView`, `CarteiraView`, `PreparoView`, `PedidoCozinhaDetalhesView`, `GestaoSagaView`, `SagaTracePanel`, `FeedbackBanner`).
- `docker-compose.yml` e `Dockerfile` — orquestração dos 3 bancos PostgreSQL, RabbitMQ, Jaeger e dos três serviços web por perfil.

## Documentação

- [`docs/visao-produto.md`](docs/visao-produto.md) — problema, público-alvo e transação distribuída
- [`docs/equipe.md`](docs/equipe.md) — integrantes e organização do time
- [`docs/adr/`](docs/adr/) — registro das decisões arquiteturais (ADR-000 a 019)
- [`docs/dominio/`](docs/dominio/) — Event Storming e diagramas C4 (níveis 1 e 2)
- [`docs/explicacoes/`](docs/explicacoes/) — resumo de cada desafio para a vitrine
- [`docs/videos/roteiro.md`](docs/videos/roteiro.md) — roteiro de gravação do vídeo final (D8)
- [`docs/briefs/`](docs/briefs/) — briefs dos requisitos pendentes para agentes operários
- [`docs/agentes/`](docs/agentes/) — especificação de requisitos, persona do arquiteto, diretrizes e modelo de brief para agentes operários
- [`docs/apresentacao/`](docs/apresentacao/) — documento técnico e slides da apresentação final (D8)
- [`docs/progresso.md`](docs/progresso.md) — entregas, evidências, cobertura da rubrica e pendências
- [`docs/abordagem-tdd.md`](docs/abordagem-tdd.md) — metodologia TDD, camadas de teste e histórico incremental vermelho → verde

## Equipe

**Equipe ratatouile** — veja [`docs/equipe.md`](docs/equipe.md).

## Disciplina

- **Professor:** Dr. Rafael S. Durelli
