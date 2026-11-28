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

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-12-extrair-preparo` no worktree `/tmp/opencode/ru-digital-br-12`, criada da base aprovada `feat/requisitos-ru-digital` (e3fd9b6). Worktree limpo no início.
- TDD: testes escritos primeiro (`preparo-http.test.ts`, `preparo-opossum.test.ts`, `postgres-preparo-http.test.ts` e o servidor falso em `helpers/servidorPreparoFalso.ts`); fase vermelha confirmada por "Cannot find module ../clients/preparo" antes da implementação.
- Arquivos alterados/adicionados:
  - Novo: `src/server/clients/preparo.ts` (cliente HTTP com `PREPARO_URL`/`PREPARO_TIMEOUT_MS`, fallback local e três circuitos `opossum`: reserva/confirmação/enfileiramento, liberação e fila).
  - Novos testes: `src/server/__tests__/preparo-http.test.ts`, `preparo-opossum.test.ts`, `postgres-preparo-http.test.ts` e `src/server/__tests__/helpers/servidorPreparoFalso.ts`.
  - `src/server/saga/fazerPedidoSaga.ts`: reservar/liberar/confirmar/enfileirar/listar fila/obter reserva passam pelo cliente quando a URL existe; retry só em operações idempotentes, circuito próprio na compensação e na fila; eventos/outbox/checkpoints inalterados.
  - `src/server/routes/preparo.ts`: API interna `POST /internal/preparo/{reservar,liberar,confirmar,enfileirar}`, `GET /internal/preparo/reserva/:pedidoId` e `GET /internal/preparo/fila`, delegando ao contexto.
  - `src/server/routes/specMinima.ts` e `src/server/http/app.ts`: `/cozinha/fila` usa HTTP no núcleo e também é servido pelo perfil `preparo`.
  - `docker-compose.yml`: `web-nucleo` recebe `PREPARO_URL`/`PREPARO_TIMEOUT_MS` e espera o healthcheck de `web-preparo`; este não recebe a URL (evita chamada a si mesmo).
  - `contracts/preparo.json` (6 paths internos), `.env.example`, `README.md`, `services/preparo.ts` (comentário) e registro em `docs/adr/0018-extracao-servicos-http.md`.
- Comandos e resultados (todos verdes):
  - `npm install` no worktree (sem adicionar dependências; `opossum` já declarado). `package-lock.json` gerado pelo npm foi removido — o repositório versiona `bun.lock`.
  - `npm run lint` (`tsc --noEmit`): OK.
  - `npm test`: 27 arquivos passaram, 10 ignorados (PG); 129 testes passados, 19 ignorados.
  - Primeira execução de `npm run test:pg` (15433/15434/15435): 19/19, mas a ordem dos arquivos naquele banco mascarou uma dependência de setup — ver correção obrigatória abaixo. Esse resultado foi **superado** pela reexecução em banco limpo.
  - `npm run test:e2e`: 13 testes passados na porta 3100 (inclui `/cozinha/fila` e compensação do BR-11).
  - `npm run build`: OK. `docker compose config -q`: válido, com `web-preparo`.
- Correção obrigatória (28/11/2026, antes da integração): o orquestrador reproduziu, em PostgreSQL 16 limpo e isolado, `error: relation "saga.seq_saga" does not exist` no teste `postgres-preparo-http.test.ts` (18 passaram, 1 falhou). O arquivo executava a SAGA sem criar o schema `saga.*`, dependendo de outro arquivo PG inicializá-lo. Corrigido **apenas no setup do teste**: `beforeAll` agora chama explicitamente `await initSagaStore()` após `contexts.init()`; nenhuma regra de domínio, SAGA de produção, ADR ou dependência foi alterada. Os demais testes novos do BR-12 (em memória) não executam SAGA com PostgreSQL e não precisavam da correção.
- Reexecução completa após a correção, em três PostgreSQL 16 **limpos** e isolados (17433/17434/17435; nomes `ru-br12-fix2-pg-*`), com as três URLs exportadas **somente** para o comando `test:pg` dentro da cadeia:
  - Comando exato: `npm run lint && npm test && DATABASE_URL_PEDIDO='postgresql://ru_pedido:ru_pedido_dev@127.0.0.1:17433/pedido_db' DATABASE_URL_PAGAMENTO='postgresql://ru_pagamento:ru_pagamento_dev@127.0.0.1:17434/pagamento_db' DATABASE_URL_PREPARO='postgresql://ru_preparo:ru_preparo_dev@127.0.0.1:17435/preparo_db' npm run test:pg && npm run test:e2e && npm run build && docker compose config -q`
  - Resultado: exit 0 em toda a cadeia. `npm test`: 27 arquivos/129 testes passaram (10 arquivos/19 testes PG ignorados). `npm run test:pg`: **10 arquivos, 19/19 testes passaram**, sem qualquer ocorrência de `saga.seq_saga`, `FAIL` ou `Failed Tests` no log. `npm run test:e2e`: 13/13. `npm run build`: OK. `docker compose config -q`: válido.
  - A falha foi reproduzida antes da correção nos containers `ru-br12-fix1-pg-*` (18/19, mesmo erro `saga.seq_saga`) e confirmada ausente depois da correção em banco totalmente limpo. Todos os containers temporários `ru-br12-fix*` e `ru-br12-pg-*` foram removidos; os PostgreSQL pré-existentes em 5433/5434/5435 não foram tocados.
- Decisões aplicadas: ADR-018 (serviço Preparo com API própria, cliente HTTP no Núcleo/BFF e fallback em processo; `pedidoId` idempotente; outbox e SAGA orquestrada no Núcleo intactos) e ADR-019 (`opossum` nas chamadas HTTP, timeout explícito, retry restrito a reserva/liberação/confirmação; enfileiramento sem retry para não duplicar a fila).
- Limitações/pendências: os processos ainda carregam todos os contextos (ADR-014); consultas fora da SAGA (painel de turno em `routes/saga.ts` e cancelamento pelo comensal em `cancelarPedidoSaga.ts`) permanecem em processo e, no Compose, leem o mesmo banco do Preparo — extração progressiva, não isolamento total. `Concluída` depende da revisão humana do PR #1.
- Revisão e integração (orquestrador, 28/11/2026): na primeira reprodução em banco limpo encontrei `relation "saga.seq_saga" does not exist` no novo teste SQL e devolvi a correção (initSagaStore no `beforeAll`); após a correção, refiz `test:pg` em três PostgreSQL novos e obtive 19/19. Demais suítes: lint OK, `npm test` 129/19 skip, `npm run test:e2e` 13/13, `npm run build` OK, `docker compose config -q` válido. Commit do operário `3946fcf` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`6c6a6d3`), sem conflitos.
