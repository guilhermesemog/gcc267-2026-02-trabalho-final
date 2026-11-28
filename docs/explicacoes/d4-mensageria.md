# D4 — Mensageria (estado atual e plano)

**O que foi feito até agora:** os eventos já têm envelope completo (`eventId`, `eventType`, `occurredAt`, `correlationId`, `aggregateId`, `version`, `context`, `payload`) e ficam persistidos em `readmodel.eventos`. O barramento, porém, ainda é **em processo** (`publicarEvento()` em `src/server/readmodel/readModel.ts`).

**Por quê:** isso permitiu entregar CQRS e replay antes de introduzir RabbitMQ, mantendo as projeções estáveis enquanto a infraestrutura evolui.

**O que falta:** RabbitMQ no Compose, `outbox` transacional nos três contextos, relay, `processed_messages`, DLQ e substituição do barramento em processo. A tarefa está no brief `docs/briefs/BR-01-mensageria-outbox.md`.

**Como verificar:** hoje, `POST /api/bff/reconstruir` reaplica os eventos; após o BR-01, o mesmo teste passará com eventos vindos do broker.
