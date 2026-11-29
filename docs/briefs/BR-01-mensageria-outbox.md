# BR-01 — Mensageria: RabbitMQ, Outbox e consumidor idempotente

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-01 — Mensageria (D4)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` (5ea69ef), aprovada em 28/11/2026 — não integrar na `main` do upstream nesta rodada
WORKTREES: `/tmp/opencode/ru-digital-br-01`, branch `work/br-01-mensageria-outbox`, criados conforme o brief primário BR-00
REFERÊNCIAS NECESSÁRIAS: `docs/agentes/Especificação de Requisitos — RU Digital.md` §§ 4.5, 5.5, 6, 7.5, 10, D4; `docs/adr/0010-mensageria-outbox.md`; `src/server/readmodel/readModel.ts`; `src/server/saga/fazerPedidoSaga.ts`; `docker-compose.yml`; `package.json`

CONTEXTO: a projeção CQRS já existe e é alimentada por `publicarEvento()` em processo, com event store em `readmodel.eventos` no banco do Pedido. Não há RabbitMQ, tabela `outbox`, `processed_messages` nem DLQ. A SAGA chama os contextos de forma síncrona (monólito modular). Os testes `npm run lint`, `npm test`, `npm run test:pg` (com as três `DATABASE_URL_*`) e `npm run test:e2e` estão verdes e devem continuar. ADR-010 aprovou RabbitMQ com `amqplib`, entrega *at-least-once*, outbox transacional e DLQ.

OBJETIVO: substituir o barramento em processo por mensageria real com garantia *at-least-once*: eventos gravados em `outbox` na mesma transação do dado, relay publicando no RabbitMQ, consumidor idempotente com `processed_messages` e DLQ. O read model passa a ser atualizado por consumidor de eventos, mantendo o replay.

PODE ALTERAR: `docker-compose.yml`, `package.json` (dependência `amqplib` aprovada em ADR-010), `bun.lock` (se regenerado), `src/server/readmodel/`, `src/server/saga/`, `src/server/contexts/`, `src/server/db/`, `src/server/__tests__/`, `e2e/`, `docs/adr/0010-mensageria-outbox.md` (registro de execução da decisão), `docs/explicacoes/d4-mensageria.md`, `README.md`, `.env.example`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0009; interfaces de UI já testadas; contratos de API pública existentes sem necessidade; dependências além de `amqplib` sem ADR aprovado.

DECISÕES APROVADAS: manter o monólito modular por enquanto; SAGA orquestrada no contexto Pedido; envelope de evento já definido em `readModel.ts`; ADR-010 (RabbitMQ, `amqplib`, outbox, DLQ, *at-least-once*); `InMemoryBus` para testes e `RabbitBus` para produção; `readmodel.eventos` alimentado pelo consumidor para preservar o replay.
DEPENDÊNCIAS: nenhuma tarefa técnica; ADR-010 aprovado. Compartilha `server.ts`, contextos e README com BR-02/BR-03 — executar em série. Pré-requisito de processo atendido: base aprovada e brief primário BR-00 registrado.

CRITÉRIOS DE ACEITE:
- `docker compose up --build` sobe RabbitMQ com exchange `topic`, filas próprias e DLQ declaradas em código.
- Teste derrubando o broker durante a gravação: nenhum evento se perde; ao voltar, o relay publica.
- Publicar o mesmo `eventId` três vezes aplica o efeito uma única vez (`processed_messages` com restrição única).
- `npm test` não exige broker (`InMemoryBus`) e `npm run test:e2e` continua verde após a troca do barramento.
- Replay (`POST /api/bff/reconstruir`) continua reconstruindo a projeção a partir dos eventos consumidos.
- ADR-010 registra broker, entrega *at-least-once*, outbox/DLQ e a dependência `amqplib`.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && docker compose up --build`. Para `test:pg`, exportar `DATABASE_URL_PEDIDO`, `DATABASE_URL_PAGAMENTO` e `DATABASE_URL_PREPARO` (caso contrário os 7 testes são ignorados). Serviços externos simulados; nenhuma credencial real.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Branch/worktree: `work/br-01-mensageria-outbox` em `/tmp/opencode/ru-digital-br-01`, criada da base aprovada `feat/requisitos-ru-digital` (HEAD `cc3045a`; o texto do brief citava `5ea69ef`). Sem commit, merge ou push.
- TDD: testes novos escritos antes da implementação e confirmados vermelhos (`Cannot find module ../readmodel/bus`), depois verdes. Nenhum teste existente foi removido ou alterado; apenas o teste novo de transação SQL foi corrigido para consultar a linha não commitada pela própria conexão.
- Arquivos alterados:
  - Novos em `src/server/readmodel/`: `eventos.ts`, `topologia.ts`, `bus.ts`, `rabbitBus.ts`, `outbox.ts`, `consumidor.ts`, `messaging.ts`, `projecao.ts`.
  - Modificados: `src/server/readmodel/readModel.ts` (`publicarEvento(input, client?)` grava na outbox; projeção/event store passam ao consumidor), `src/server/contexts/{pedido,pagamento,preparo}.ts` (DDL da outbox; transição de status da cozinha com evento na mesma transação + drain após COMMIT), `docker-compose.yml` (serviço RabbitMQ + healthcheck de conectividade AMQP + `RABBITMQ_URL` no web), `package.json` (`amqplib` e `@types/amqplib`), `.env.example`, `README.md`, `docs/explicacoes/d4-mensageria.md`, `docs/adr/0010-mensageria-outbox.md` (registro de execução), este brief.
  - Testes novos: `src/server/__tests__/mensageria.test.ts` (3 testes) e `src/server/__tests__/postgres-outbox.test.ts` (2 testes). `src/server/__tests__/postgres-readmodel.test.ts` e `e2e/sistema.spec.ts` permaneceram inalterados.
- Comandos e resultados: `npm run lint` OK; `npm test` 43 aprovados / 9 ignorados (sem broker); `npm run test:pg` com as três `DATABASE_URL_*` 9 aprovados (7 anteriores + 2 novos); `npm run test:e2e` 4 aprovados na porta 3100. `docker compose up --build` com os 5 serviços: web healthy, RabbitMQ healthy, exchanges `ru.eventos` e `ru.dlq` (topic) e filas `ru.readmodel`/`ru.readmodel.dlq` confirmadas pela API de gestão. Por conflito de portas com os PostgreSQL já em execução (5433/5434/5435), a subida de validação usou um override temporário fora do worktree com nomes/portas isolados (15433-15435, 15672/15772, 13100); o stack de validação foi removido ao final, sem tocar nos containers pré-existentes.
- Critérios de aceite verificados: (1) compose sobe broker com topic exchange/fila/DLQ declarados em código; (2) teste unitário e teste SQL com broker simulado fora do ar retêm o evento e o relay publica ao voltar — reproduzido também ao vivo: com o container RabbitMQ parado, um pedido gerou 2 pendentes na outbox e nenhuma projeção; após religar, pendentes = 0, 8 eventos/8 processados/2 pedidos e DLQ vazia; (3) mesmo `eventId` publicado 3 vezes gera 1 evento, 1 processamento e o efeito da primeira versão; (4) `npm test` e E2E verdes sem broker; (5) replay via `POST /api/bff/reconstruir` processou 8 eventos e reconstruiu 2 pedidos; (6) ADR-010 registra broker, entrega *at-least-once*, outbox/DLQ e `amqplib`.
- Decisões/limitações tomadas no escopo aprovado: barramento padrão é `InMemoryBus` quando `RABBITMQ_URL` está vazio; `RabbitBus` possui retry de consumidor com backoff e DLQ, e reconecta após queda do broker; `server.ts` não foi alterado (bootstrap feito por `initReadModel()` → `initMessaging()`); o relay de outbox usa polling de 1 s; publicações da SAGA que não recebem `client` usam transação própria na outbox, enquanto a transição da cozinha demonstra a gravação na mesma transação do agregado.
- Pendências para o orquestrador: conferir se o override de portas do Compose precisa ser documentado no ambiente de demonstração. Nenhuma tarefa foi marcada `Concluída` pelo operário.
- Revisão e integração (orquestrador, 28/11/2026): diff conferido com os limites do brief (sem `docs/agentes/`, ADRs 0000-0009, `server.ts`, UI ou lockfile); suíte reproduzida no worktree — `npm run lint` OK, `npm test` 43/9 skip, `npm run test:pg` 9/9 com as três URLs, `npm run test:e2e` 4/4, `docker compose config -q` OK. Commit do operário `8ae2aa2` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`406b4a5`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana do PR #1; `Concluída` só após essa revisão.
