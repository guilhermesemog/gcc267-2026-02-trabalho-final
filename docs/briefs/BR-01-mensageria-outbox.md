# BR-01 — Mensageria: RabbitMQ, Outbox e consumidor idempotente

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-01 — Mensageria (D4)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `main` — somente após aprovação e integração das alterações pendentes atuais
WORKTREES: um worktree exclusivo, criado pelo orquestrador (brief primário de orquestração antes de provisionar)
REFERÊNCIAS NECESSÁRIAS: `docs/agentes/Especificação de Requisitos — RU Digital.md` §§ 4.5, 5.5, 6, 7.5, 10, D4; `src/server/readmodel/readModel.ts`; `src/server/saga/fazerPedidoSaga.ts`; `docker-compose.yml`

CONTEXTO: a projeção CQRS já existe e é alimentada por `publicarEvento()` em processo, com event store em `readmodel.eventos` no banco do Pedido. Não há RabbitMQ, tabela `outbox`, `processed_messages` nem DLQ. A SAGA chama os contextos de forma síncrona (monólito modular). Os testes `npm test`, `npm run test:pg` e `npm run test:e2e` estão verdes e devem continuar.

OBJETIVO: substituir o barramento em processo por mensageria real com garantia *at-least-once*: eventos gravados em `outbox` na mesma transação do dado, relay publicando no RabbitMQ, consumidor idempotente com `processed_messages` e DLQ. O read model passa a ser atualizado por consumidor de eventos, mantendo o replay.

PODE ALTERAR: `docker-compose.yml`, `src/server/readmodel/`, `src/server/saga/`, `src/server/contexts/`, `src/server/db/`, `src/server/__tests__/`, `e2e/`, `docs/adr/005-*.md`, `docs/explicacoes/d4-mensageria.md`, `README.md`, `.env.example`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`, interfaces de UI já testadas, contratos de API pública existentes sem necessidade, dependências sem ADR aprovado.

DECISÕES APROVADAS: manter o monólito modular por enquanto; SAGA orquestrada no contexto Pedido; eventos com envelope já definido em `readModel.ts`.
DEPENDÊNCIAS: nenhuma tarefa técnica; porém compartilha `server.ts`, contextos e README com BR-02/BR-03/BR-04 — executar em série. Pré-requisito de processo: base `main` limpa e revisada.

CRITÉRIOS DE ACEITE:
- `docker compose up --build` sobe RabbitMQ com exchange `topic`, filas próprias e DLQ declaradas em código.
- Teste derrubando o broker durante a gravação: nenhum evento se perde; ao voltar, o relay publica.
- Publicar o mesmo `eventId` três vezes aplica o efeito uma única vez (`processed_messages` com restrição única).
- `npm run test:e2e` continua verde após a troca do barramento.
- ADR-005 registra broker, entrega *at-least-once* e consequências.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && docker compose up --build`.

STATUS: Pendente
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Ao terminar com testes verdes mas sem revisão/integração, usar `Implementada — aguardando revisão/integração`.
