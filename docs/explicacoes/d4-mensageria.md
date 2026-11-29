# D4 — Mensageria (RabbitMQ, Outbox e consumidor idempotente)

**Decisão:** ADR-010 — RabbitMQ com `amqplib`, entrega *at-least-once*, outbox transacional e DLQ.

**O que mudou em relação ao D3:** o barramento em processo foi substituído por uma abstração
`MessageBus`. `publicarEvento(input, client?)` não aplica mais a projeção diretamente: ele
grava o envelope `EventoDominio` na tabela `outbox` do contexto (quando `client` é injetado,
na **mesma transação do agregado**) e o relay publica no exchange `ru.eventos` com routing key
por tipo de evento. O evento só é considerado publicado após a confirmação do broker.

**Topologia declarada em código** (`src/server/readmodel/rabbitBus.ts`):
- exchanges `ru.eventos` (topic) e `ru.dlq` (topic);
- fila `ru.readmodel` (própria do consumidor, com dead-letter para `ru.dlq`) e `ru.readmodel.dlq`.

**Idempotência:** o consumidor grava `processed_messages(fila, event_id)` com chave única na
mesma transação em que insere em `readmodel.eventos` e atualiza `readmodel.pedidos`. Assim,
uma mensagem repetida três vezes aplica o efeito uma única vez. Falhas no processamento fazem
retry com backoff e, esgotadas as tentativas, a mensagem vai para a DLQ.

**Sem broker:** quando `RABBITMQ_URL` não está configurada (caso de `npm test` e dos E2E), o
sistema usa `InMemoryBus`. O relay continua drenando a outbox; os testes simulam o broker fora
do ar para provar que nenhum evento se perde.

**Replay:** `POST /api/bff/reconstruir` continua lendo `readmodel.eventos` — agora alimentado
pelo consumidor — e reaplicando a projeção (RF-22).

**Como verificar:** `npm run lint && npm test && npm run test:pg && npm run test:e2e` e
`docker compose up --build`. O painel do RabbitMQ fica em `http://localhost:15672`.
