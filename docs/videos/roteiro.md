# Roteiro do vídeo de apresentação — RU Digital (D8 / BR-14)

**Formato:** vídeo (~9 min), sete blocos da [Seção 9 do escopo reduzido](../escopo-reduzido-oficial.md#9-roteiro-do-vídeo-de-apresentação-sugestão).
**Regra da apresentação:** provar o checklist com comportamento observável, não mostrar telas.
**Limites aprovados:** sem caos ao vivo e sem teste de carga. A falha é **injetada de propósito** e
revertida ao final; tudo roda local com `docker compose up --build`. Nenhum segredo é digitado ou
versionado — use apenas o `.env.example` e os valores padrão de desenvolvimento do Compose.

> Todos os integrantes falam e devem saber explicar qualquer bloco (a arguição é avaliada).
> Sugestão: cada pessoa narra ao menos dois blocos e responde perguntas sobre os sete.

## Visão geral

| Bloco | Duração | O que prova |
|---|---|---|
| 1. Problema e transação | 1 min | RF-1 a RF-6; a transação que atravessa Pedido → Preparo → Pagamento |
| 2. Arquitetura e contextos | 1 min | 3 contextos, BFF, SAGA, broker, C4 |
| 3. Subida + fluxo feliz | 2 min | `docker compose up --build`, `/pedidos`, `/bff/meus-pedidos`, `/cozinha/fila`, correlation-id |
| 4. Falha injetada e compensação | 2 min | `POST /admin/gateway/falha` com `recusar`, reserva liberada, pedido cancelado |
| 5. Serviço derrubado | 1 min | `docker stop pagamento`, BFF `200` degradado, circuito aberto, recuperação |
| 6. Outbox e idempotência | 1 min | teste da mensagem duplicada (efeito único) + `outbox`/`processed_messages` |
| 7. ADRs e lições | 1 min | decisões, decisão mais difícil, o que quebrou no caminho |

## Antes de gravar (checklist)

```bash
cd <raiz-do-repositorio>
cp .env.example .env          # opcional; .env é ignorado pelo Git — nunca versionar
docker compose up --build
docker compose ps             # todos os serviços "healthy"
curl -fsS http://127.0.0.1:3000/health/ready
```

Deixe um terminal com `docker compose logs -f web-nucleo web-pagamento web-preparo` aberto
durante toda a gravação. Os comandos abaixo usam os caminhos da spec reduzida; as rotas
`/api/...` legadas continuam existindo (mapa no README, seção "Contratos mínimos da spec reduzida").

---

## Bloco 1 — Problema, público e a transação (1 min)

**Falar:** filas e falta de previsibilidade no RU; público é aluno (comensal) e cozinha. A transação
que atravessa contextos: *pedir refeição → reservar porção no turno → cobrar → confirmar*; se o
pagamento falha, a porção é liberada e o pedido é cancelado.

**Mostrar:** o diagrama de contexto (C4 nível 1) em [`docs/dominio/c4.md`](../dominio/c4.md) e a
tabela da SAGA na [Seção 4](../escopo-reduzido-oficial.md#4-saga-orquestrada-no-núcleo).
Nenhum comando neste bloco — é a narrativa.

## Bloco 2 — Arquitetura e mapa de contextos (1 min)

**Falar/mostrar:** C4 nível 2 do mesmo arquivo. Núcleo (Pedido + SAGA + BFF/read model),
Pagamento, Preparo, cada um com seu PostgreSQL; RabbitMQ entre serviços; gateway como entrada
única. Contextos não acessam tabelas uns dos outros; a SAGA é o único componente que conhece a
sequência completa. Cite os ADRs [0003](../adr/0003-fronteiras-e-database-per-service.md),
[0004](../adr/0004-bff.md) e [0005](../adr/0005-saga-orquestrada.md).

## Bloco 3 — `docker compose up --build` e fluxo feliz (2 min)

**Comandos (executar na ordem, em um terminal à parte para aparecerem na gravação):**

```bash
docker compose up --build
docker compose ps
curl -fsS http://127.0.0.1:3000/health/ready
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
curl -i -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/cozinha/fila
```

**O que mostrar:**

- `POST /pedidos` responde **202** com `{"pedidoId":"..."}` (o desfecho vem depois, no read model).
- `GET /bff/meus-pedidos` traz o pedido com `statusPedido: CONFIRMADO`, `statusPagamento: APROVADO`,
  `statusPreparo: em_preparo` (ou `pronto`, se a cozinha já avançou) e `degradado: false`.
- `GET /cozinha/fila` lista o mesmo pedido confirmado.
- Cabeçalho de resposta `x-correlation-id` — copie o valor e mostre nos logs dos três contêineres:
  toda linha é JSON com `service`, `level`, `correlationId`, `orderId` (e `traceId`/`spanId`).
  Na SAGA o identificador vira `SAGA-####` e viaja no cabeçalho `X-Correlation-Id` e como
  `paymentAttemptId` na chamada ao Pagamento; é o mesmo fio condutor do gateway aos consumidores.
- Opcional: `http://localhost:16686` (Jaeger) com o span `saga.fazer-pedido` e
  `pagamento.cobrarPedido` compartilhando o `traceId`.

## Bloco 4 — Falha injetada e SAGA compensando (2 min)

**Comandos:**

```bash
# Injeção controlada da falha (modo "recusar"): sem débito, sem estorno
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"recusar"}'

curl -i -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'

# Restauração no fim do bloco
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
```

**O que mostrar:**

- A resposta do `POST /pedidos` continua **202** — a falha aparece no desfecho, não no HTTP.
- No read model: `statusPedido: CANCELADO`, `statusPagamento: RECUSADO`, `statusPreparo: liberado`.
- Nos logs, na ordem: `PagamentoRecusado` → `ReservaLiberada` → `PedidoCancelado`, todos com o
  mesmo `correlationId`/`orderId` do pedido. Mostre que **não** houve `DEBITO_EFETUADO` (recusa
  antes do débito, então não há estorno).
- Explique a compensação em voz alta: "reservou, cobrou, recusou → liberou a reserva e cancelou".
- Volte com `{"modo":"normal"}` antes de seguir para o bloco 5.

## Bloco 5 — Serviço derrubado, circuito aberto e recuperação (1 min)

O enunciado escreve `docker stop pagamento`. **Neste Compose o contêiner se chama
`ru-digital-web-pagamento`** (`container_name` em `docker-compose.yml`), então use o nome real ou
o equivalente por serviço:

```bash
docker stop pagamento                    # forma canônica do enunciado
# na prática, um destes dois:
docker stop ru-digital-web-pagamento
# ou: docker compose stop web-pagamento

# O BFF não devolve 500:
curl -sS -i http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
docker compose logs web-nucleo | grep -Ei 'circuito|degradado'

# Opcional: também marcar readiness degradado no núcleo (modo timeout é injetado nele)
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"timeout"}'
curl -sS -i http://127.0.0.1:3000/health/ready
```

**O que mostrar:**

- `/bff/meus-pedidos` responde **200** com `degradado: true` e `aviso` — nunca `500`. O campo
  `pedidos` continua presente. Este é o sinal confiável de que o serviço está fora: o BFF consulta
  o Pagamento por HTTP.
- Com a flag `timeout` injetada (ou com o circuito interno aberto), `/health/ready` responde
  **503** com `contexts.pagamento` degradado; `/health/live` segue 200 (liveness não consulta
  dependências). Se apenas o contêiner tiver sido parado, o readiness do núcleo pode continuar
  200 — por isso a injeção explícita antes de mostrar o 503.
- Repita a consulta ao BFF algumas vezes com o serviço fora: o circuito `opossum` abre (5 falhas,
  `resetTimeout` 30 s, sonda em meio-aberto) e os logs mostram `bff.degradado` /
  `bff.circuito.*` com o `correlationId`; novas chamadas falham rápido (`CircuitOpenError`) sem
  tentar HTTP. A SAGA usa circuitos próprios (`circuitoPagamentoHttp` e `circuitoEstornoHttp`,
  este último separado para a compensação não ser suprimida).

**Recuperação (ainda no bloco 5):**

```bash
docker start ru-digital-web-pagamento     # ou: docker compose start web-pagamento
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
curl -sS -i http://127.0.0.1:3000/health/ready   # volta a 200
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'  # degradado: false
```

Mostre a sonda em meio-aberto fechando o circuito. ADRs: [0011](../adr/0011-resiliencia-observabilidade.md)
e [0019](../adr/0019-biblioteca-resiliencia.md).

## Bloco 6 — Outbox e idempotência (1 min)

**Comandos:**

```bash
# Teste da mensagem duplicada: mesmo eventId entregue duas vezes, efeito único
npx vitest run src/server/__tests__/saga-cenarios-forcados.test.ts -t 'mensagem duplicada'
# Suíte completa (inclui mensageria.test.ts e os testes de outbox)
npm test
```

**O que mostrar (saída do teste e, se couber, o código):**

- O teste `cenário 6 — mensagem duplicada entregue duas vezes: efeito único` chama
  `publicarEvento(evento)` duas vezes com o mesmo `eventId` e afirma: **1** evento no read model,
  **+1** em `processed_messages` e **1** linha na `outbox`.
- Explique o desenho: `publicarEvento` grava na tabela `outbox` **na mesma transação** do agregado;
  o relay publica no exchange `ru.eventos` (routing key por tipo); o consumidor registra
  `processed_messages(fila, event_id)` na mesma transação em que aplica a projeção → entrega
  *at-least-once*, efeito uma única vez.
- Opcional: painel do RabbitMQ em `http://localhost:15672` (credenciais padrão de dev do Compose,
  documentadas no README/.env.example) mostrando `ru.eventos`, `ru.readmodel` e `ru.readmodel.dlq`.
- Se houver tempo, `npm run test:pg` cobre a outbox transacional com PostgreSQL real (rollback sem
  resíduo; evento retido com broker fora e publicado ao voltar). ADR:
  [0010](../adr/0010-mensageria-outbox.md).

## Bloco 7 — ADRs, decisão difícil e o que quebrou (1 min)

**Mostrar o índice em [`docs/adr/0000-registro-de-decisoes.md`](../adr/0000-registro-de-decisoes.md)** e
destacar, sem aprofundar cada um:

- [0005](../adr/0005-saga-orquestrada.md) — **decisão mais difícil:** coreografada × orquestrada;
  venceu a orquestração no Pedido por ser explicável e testável, com histórico por `correlationId`.
- [0010](../adr/0010-mensageria-outbox.md) — RabbitMQ + outbox + idempotência (preço: consistência
  eventual no read model).
- [0017](../adr/0017-contratos-minimos-e-aliases.md) — aliases da spec reduzida sem quebrar as
  rotas `/api/...`.
- [0018](../adr/0018-extracao-servicos-http.md) e [0019](../adr/0019-biblioteca-resiliencia.md) —
  extração HTTP de Pagamento/Preparo e `opossum` no Núcleo/BFF.
- [0016](../adr/0016-qualidade-ci-e-deploy.md) — segredos fora do Git e deploy local reprodutível
  via Compose (deploy em nuvem segue pendente de decisão humana).

**O que quebrou no meio do caminho (falar com naturalidade):** a SAGA original não era retomável —
o estado em `saga.execucoes` era só auditoria; corrigido em [0013](../adr/0013-recuperacao-saga.md).
O refresh constante do Vite atrapalhava o login; corrigido em [0009](../adr/0009-sessao-e-hmr.md).
Nada disso foi escondido: virou ADR e teste de regressão.

**Encerrar:** reforçar que a falha foi injetada, a compensação apareceu nos logs, o sistema voltou
ao normal e nenhuma credencial real foi usada. Convidar perguntas sobre qualquer bloco.

---

## Referências operacionais

- Subida, portas, health checks e variáveis: [`README.md`](../README.md)
- Roteiro detalhado de resiliência (D7): [`docs/caos/roteiro.md`](../caos/roteiro.md)
- Explicação curta do desafio: [`docs/explicacoes/d8-entrega-e-operacao.md`](../explicacoes/d8-entrega-e-operacao.md)
- Equipe e arguição: [`docs/equipe.md`](../equipe.md)
