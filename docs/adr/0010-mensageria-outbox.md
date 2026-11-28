# ADR-010 — Mensageria RabbitMQ, Outbox e entrega *at-least-once*

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

O desafio D4 exige broker real, `outbox` transacional, consumidor idempotente e DLQ. Hoje
`publicarEvento()` grava em `readmodel.eventos` e aplica a projeção em processo (ADR-008,
decisão temporária). Os três contextos já abrem transações explícitas (`BEGIN`/`COMMIT` com
`client`), portanto é possível gravar o evento na mesma transação do dado. Nenhuma biblioteca
AMQP está instalada; a CI instala dependências com `npm install`.

## Opções consideradas

1. Manter o barramento em processo — mais simples, mas não atende D4, a rubrica nem o teste do caos.
2. RabbitMQ com `amqplib`: exchange `topic` por tipo de evento, `outbox` por contexto, relay por
   polling, fila própria por consumidor, DLQ e `processed_messages` — atende à especificação com
   uma dependência pequena e um padrão consolidado.
3. Implementar AMQP 0-9-1 manualmente sobre TCP — evita dependência, mas é complexo e frágil para
   uma equipe de estudantes que precisa explicar cada linha na vitrine.
4. Kafka ou Redis Streams — infraestrutura maior que a necessária neste momento.

## Decisão

Adotar a opção 2, com estes contratos:

- `interface MessageBus { publicar(evento), consumir(fila, handler) }`, com `InMemoryBus` para
  testes unitários e `RabbitBus` para produção. O envelope `EventoDominio` permanece inalterado.
- `publicarEvento(input, client?)` passa a gravar em `outbox` **na mesma transação do agregado**;
  um relay publica no exchange `ru.eventos` (routing key por tipo de evento).
- Cada consumidor tem sua fila e sua DLQ (`.dlq`). O consumidor registra
  `processed_messages(fila, event_id)` com restrição única **na mesma transação** em que aplica a
  projeção; `readmodel.eventos` passa a ser alimentado pelo consumidor, preservando o replay (RF-22).
- Publicação com retry/backoff; esgotadas as tentativas, a mensagem vai para a DLQ. Com o broker
  fora do ar, os eventos permanecem retidos no `outbox` e são publicados quando ele volta.
- Configuração por `RABBITMQ_URL` em `.env.example`; nenhum segredo versionado.
- Dependência: `amqplib` (e seus tipos) em `package.json`. `bun.lock` não participa da esteira
  da CI, que usa `npm install`.

## Consequências

- Nenhum evento se perde se o broker cair durante a gravação; mensagens duplicadas produzem efeito
  único.
- `npm test` continua sem exigir broker; o teste de integração usa o RabbitMQ do `docker compose`.
- O read model passa a ser eventualmente consistente — previsto em ADR-003.
- ADR-005 continua tratando apenas da orquestração da SAGA; a numeração equivocada dos briefs
  (que citavam ADR-005 para o broker) foi corrigida.

## Registro de execução (BR-01)

- Branch/worktree: `work/br-01-mensageria-outbox` em `/tmp/opencode/ru-digital-br-01`, base `cc3045a`.
- Implementado: `MessageBus`/`InMemoryBus`/`RabbitBus`, topologia topic + DLQ declarada em código,
  `outbox` nos três contextos com gravação na transação do agregado, relay com retry, consumidor
  com `processed_messages(fila, event_id)` na mesma transação da projeção e do event store.
- Dependência adicionada: `amqplib` e seu tipo `@types/amqplib` (dev), conforme decisão acima.
- Validação: `npm run lint`, `npm test` (43 aprovados / 9 ignorados), `npm run test:pg`
  (9 aprovados, incluindo 2 novos de outbox) e `npm run test:e2e` (4 aprovados). Compose subiu
  os 5 serviços com RabbitMQ healthy; exchanges `ru.eventos`/`ru.dlq` (topic) e filas
  `ru.readmodel`/`ru.readmodel.dlq` confirmadas via API de gestão. Teste de caos real: com o
  broker parado, um pedido gravou 2 eventos na outbox sem perda; ao religar, o relay publicou,
  zerou os pendentes e o consumidor atualizou a projeção (8 eventos, 8 processados, 2 pedidos,
  DLQ vazia). Replay via `POST /api/bff/reconstruir` processou 8 eventos e reconstruiu 2 pedidos.
- Status da decisão: implementada e validada; permanece `Aceita`, aguardando revisão/integração
  pelo orquestrador (sem merge/push nesta rodada).
