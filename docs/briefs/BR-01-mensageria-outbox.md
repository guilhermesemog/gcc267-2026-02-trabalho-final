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

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Ao terminar com testes verdes mas sem revisão/integração, usar `Implementada — aguardando revisão/integração`.
