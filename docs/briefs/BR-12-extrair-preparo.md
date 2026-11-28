# BR-12 — Extrair o serviço Preparo (D3)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-12 — Serviço Preparo com API própria e cliente HTTP no Núcleo/BFF
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09, BR-10 e BR-11 integrados
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 2, 3 (RF-5), 4, 8; `docs/adr/0018-extracao-servicos-http.md`; `src/server/saga/fazerPedidoSaga.ts`; `src/server/routes/preparo.ts`; `src/server/http/app.ts`; `docker-compose.yml`

CONTEXTO: o Pagamento já foi extraído em BR-11. O Preparo ainda é chamado em processo pela SAGA (reservar/liberar/enfileirar) e pelo endpoint da cozinha. ADR-018 prevê extração com `PREPARO_URL` e fallback local.

OBJETIVO: fazer o Preparo operar como serviço independente no Compose, com reserva e fila acessadas por API, mantendo capacidade, idempotência e compensações.

PODE ALTERAR: `src/server/clients/`, `src/server/saga/`, `src/server/routes/`, `src/server/http/app.ts`, `src/server/contexts/preparo.ts`, `services/`, `docker-compose.yml`, `.env.example`, `contracts/preparo.json`, `src/server/__tests__/`, `e2e/`, `docs/adr/0018-*` (registro), `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0017 e 0019; auth; regras de pagamento/cardápio/carteira; dependências novas.

DECISÕES APROVADAS: ADR-018 — cliente HTTP com `PREPARO_URL`, fallback local, reserva idempotente por `pedidoId`, eventos via outbox; SAGA orquestrada no Núcleo.
DEPENDÊNCIAS: BR-11 integrado.

CRITÉRIOS DE ACEITE:
- Com `PREPARO_URL` definida, reservar/liberar/enfileirar e `GET /cozinha/fila` usam HTTP; sem a variável, o comportamento local permanece (suítes verdes).
- Capacidade do turno nunca é estourada; pedido sem vagas é CANCELADO sem cobrança (cenário 1 da SAGA).
- Compensação do BR-11 (pagamento recusado) ainda libera a reserva remotamente quando aplicável.
- Compose sobe `web-preparo` com banco próprio; `docker compose config -q` válido.
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes.

VALIDAÇÃO: cadeia completa com `test:pg` em bancos limpos isolados; serviços externos simulados; sem credenciais reais.

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar e ao terminar; usar `Implementada — aguardando revisão/integração` até revisão/merge.
