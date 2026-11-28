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
