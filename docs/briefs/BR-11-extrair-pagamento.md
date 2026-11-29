# BR-11 — Extrair o serviço Pagamento (D3)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-11 — Serviço Pagamento com API própria e cliente HTTP no Núcleo
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09 e BR-10 integrados
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 2, 4, 8; `docs/adr/0018-extracao-servicos-http.md`; `docs/adr/0019-biblioteca-resiliencia.md`; `src/server/saga/fazerPedidoSaga.ts`; `src/server/http/app.ts`; `services/`; `docker-compose.yml`

CONTEXTO: hoje os perfis carregam todos os contextos e a SAGA chama `pagamentoContext` em processo. ADR-018 aprovou extração com cliente HTTP quando `PAGAMENTO_URL` existe e fallback local quando não existe. ADR-019 aprovou `opossum` como biblioteca de circuit breaker.

OBJETIVO: fazer o Pagamento operar como serviço independente no Compose, com o Núcleo cobrando/estornando por API e preservando idempotência e compensações.

PODE ALTERAR: `src/server/clients/` (novo), `src/server/saga/`, `src/server/routes/`, `src/server/http/app.ts`, `src/server/contexts/pagamento.ts`, `services/`, `docker-compose.yml`, `.env.example`, `package.json` (somente dependência `opossum` aprovada), `contracts/pagamento.json`, `src/server/__tests__/`, `e2e/`, `docs/adr/0018-*` e `docs/adr/0019-*` (registros), `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0017; regras de idempotência/ledger/cardápio/reserva/retirada; autenticação; dependências além de `opossum`.

DECISÕES APROVADAS: ADR-018 (URLs `PAGAMENTO_URL`/`PREPARO_URL`, fallback local, mesmas chaves de idempotência, eventos via outbox); ADR-019 (`opossum` no Núcleo→Pagamento); modos de falha `normal/recusar/timeout` da spec.
DEPENDÊNCIAS: BR-09 e BR-10 integrados. BR-12 (Preparo) virá depois.

CRITÉRIOS DE ACEITE:
- Com `PAGAMENTO_URL` definida, a SAGA cobra e estorna por HTTP no serviço Pagamento; sem a variável, usa a função local (suítes atuais continuam verdes).
- `paymentAttemptId` continua igual ao `correlationId`; mensagem duplicada e estorno repetido não duplicam efeito.
- Modo `recusar` no gateway faz a SAGA liberar a reserva e cancelar o pedido; modo `timeout` é tratado por timeout/retry/circuit breaker sem 500 no BFF.
- Compose sobe `web-pagamento` com banco próprio e o Núcleo aponta para ele; `docker compose config -q` válido.
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes; nenhuma suíte removida.

VALIDAÇÃO: cadeia completa com `test:pg` em bancos limpos isolados; serviços externos simulados; sem credenciais reais.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-11-extrair-pagamento`, worktree `/tmp/opencode/ru-digital-br-11`, base `feat/requisitos-ru-digital` (7ef80a4). Diretrizes, brief, ADR-018/019 e spec reduzida §§ 2, 4, 8 lidos antes da edição. Investigação de `fazerPedidoSaga.ts`, `contexts/pagamento.ts`, `routes/pagamento.ts`, `http/app.ts`, `services/` e Compose concluída. Execução com TDD, sem commit/merge/push.
- Implementação (TDD, testes escritos primeiro e vistos vermelhos):
  - `src/server/clients/pagamento.ts` (novo) — cliente HTTP condicionado a `PAGAMENTO_URL`, timeout `PAGAMENTO_TIMEOUT_MS`, `X-Correlation-Id`, `paymentAttemptId` inalterado, `cobrar/estornar/perfil` e adapter `opossum` com `estado`, `metricas`, `estatisticasOpossum`, `reset`, `shutdown`; circuitos separados para cobrança e estorno.
  - `src/server/clients/opossum.d.ts` (novo) — declaração mínima da API usada (a lib não publica tipos); nenhuma outra dependência adicionada.
  - `src/server/saga/fazerPedidoSaga.ts` — `circuitoPagamento` agora delega ao opossum quando há URL (mantém API/métricas para health e BFF); perfil, cobrança e estorno passam pelo cliente HTTP; fallback local preservado; SAGA, outbox e compensações inalteradas.
  - `src/server/routes/pagamento.ts` — rotas internas validadas `POST /internal/pagamento/cobrar`, `POST /internal/pagamento/estornar`, `GET /internal/pagamento/perfil/:usuarioId`.
  - `src/server/routes/specMinima.ts` — `POST /pedidos` consulta o perfil pelo cliente quando há URL.
  - `docker-compose.yml` — `web-nucleo` usa `PAGAMENTO_URL=http://web-pagamento:3000` e depende do healthcheck de `web-pagamento`; `web-pagamento` não recebe a URL (evita auto-chamada).
  - `.env.example`, `README.md`, `contracts/pagamento.json`, `docs/adr/0018-*`, `docs/adr/0019-*`, `services/nucleo.ts`, `services/pagamento.ts` — documentação/contrato/registros; `package.json` — única dependência nova: `opossum@^10.0.0` (versão instalada: `10.0.0`).
  - Testes novos: `src/server/__tests__/pagamento-http.test.ts` (5), `src/server/__tests__/pagamento-opossum.test.ts` (2), 1 caso novo em `e2e/sistema.spec.ts`.
- Validação executada na cadeia completa (tudo verde): `npm run lint` (tsc sem erros); `npm test` — 25 arquivos/121 testes aprovados, 9 arquivos/17 testes ignorados conforme esperado; `npm run test:pg` — 9 arquivos/17 testes aprovados em bancos limpos isolados 15433/15434/15435 (URLs exportadas somente nesse comando; contêineres e volumes temporários removidos ao final; pré-existentes 5433/5434/5435 intocados); `npm run test:e2e` — 13/13 aprovados na porta 3100; `npm run build` — build Vite concluído; `docker compose config -q` — válido com `web-pagamento`.
- Decisões registradas: ADR-018 (extração HTTP com fallback; mesmas chaves de idempotência; SAGA/outbox no Núcleo) e ADR-019 (`opossum` com timeout/retry explícitos e correlation-id preservado). Circuito de estorno é independente do circuito de cobrança para a compensação não ser suprimida. Não foi feito commit/merge/push; worktree e branch deixados disponíveis para revisão.
- Limitações/pendências: (1) `bun.lock` não foi atualizado — brief autorizava somente `package.json`; a CI usa `npm install`; (2) preparo segue em processo (BR-12); (3) health/BFF ainda leem a flag local do Pagamento (no Compose é o mesmo banco), e os contextos continuam carregados em todos os perfis conforme ADR-014; (4) as rotas internas não exigem sessão (autenticação fora da spec) — exponha somente em rede protegida; (5) timeout no cliente não interrompe processamento já iniciado no servidor, mas a chave de idempotência evita duplicação de efeito. `Concluída` depende da revisão humana do PR #1.
- Revisão e integração (orquestrador, 28/11/2026): diff revisado (cliente HTTP, API interna, SAGA com fallback local, `opossum@10.0.0` como única dependência nova, Compose com `web-pagamento`); suíte reproduzida — `npm run lint` OK, `npm test` 121/17 skip, `npm run test:e2e` 13/13, `npm run test:pg` 17/17 em PostgreSQL limpos, `npm run build` OK, `docker compose config -q` OK. Commit do operário `25e4b1d` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`eea365a`), sem conflitos.
