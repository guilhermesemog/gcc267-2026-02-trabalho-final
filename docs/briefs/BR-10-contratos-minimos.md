# BR-10 — Contratos mínimos da spec reduzida (D3)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-10 — Aliases de API, falha configurável e cabeçalho `comensalId`
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09 integrado
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 3 e 4; `docs/adr/0017-contratos-minimos-e-aliases.md`; `src/server/routes/`; `src/server/http/app.ts`; `contracts/`; `.env.example`

CONTEXTO: a spec reduzida exige `POST /pedidos` → 202 `{pedidoId}`, `GET /bff/meus-pedidos`, `GET /cozinha/fila`, `POST /admin/gateway/falha` com `normal|recusar|timeout` e `comensalId` no cabeçalho, sem autenticação. As rotas atuais (`/api/...`) têm suítes verdes e devem continuar funcionando.

OBJETIVO: expor os caminhos mínimos da spec como aliases das operações já existentes, sem reescrever regras de negócio nem remover rotas legadas.

PODE ALTERAR: `src/server/routes/`, `src/server/http/app.ts`, `src/server/contexts/pagamento.ts` (apenas configuração de modo de falha), `src/types/ru.ts`, `contracts/`, `src/server/__tests__/`, `e2e/`, `.env.example`, `README.md`, `docs/adr/0017-*` (registro), e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0016; auth existente; regras de SAGA/cardápio/carteira/mensageria/resiliência; dependências novas.

DECISÕES APROVADAS: ADR-017 — aliases, não substituição; `comensalId` no cabeçalho quando presente (legacy permanece sem ele); modos `normal/recusar/timeout` substituem a flag booleana como interface administrativa, com alias legado.
DEPENDÊNCIAS: BR-09 integrado.

CRITÉRIOS DE ACEITE:
- `POST /pedidos` responde 202 com `{ pedidoId }` e usa `comensalId` do cabeçalho; valor do pedido vem do seed/cardápio fixo.
- `GET /bff/meus-pedidos` e `GET /cozinha/fila` devolvem a leitura agregada e a fila, respectivamente, pelos novos caminhos.
- `POST /admin/gateway/falha` aceita `normal`, `recusar` e `timeout` e afeta a cobrança da SAGA; modo `recusar` gera compensação (reserva liberada + pedido CANCELADO).
- Testes unitários/E2E cobrem os quatro aliases, incluindo o cenário de recusa; suítes existentes permanecem verdes.
- Contratos OpenAPI e README documentam os novos caminhos e a convivência com os legados.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build`. `test:pg` em PostgreSQL limpos isolados; URLs escopadas somente a esse comando.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): worktree `/tmp/opencode/ru-digital-br-10`, branch `work/br-10-contratos-minimos` (base `feat/requisitos-ru-digital` @ c7be942, com BR-09 integrado). Agente operário iniciou investigação das rotas atuais antes de editar. Sem commit, merge, push ou limpeza de worktree.
- TDD (red → green): escritos primeiro `src/server/__tests__/contratos-minimos.test.ts` e `e2e/contratos-minimos.spec.ts`; 6 testes unitários falharam (404 nas quatro rotas novas) antes da implementação.
- Arquivos alterados: `src/server/routes/specMinima.ts` (novo, quatro aliases), `src/server/http/app.ts` (registro nos perfis núcleo/pagamento), `src/server/contexts/pagamento.ts` (modo de falha persistido + checagem na cobrança), `src/types/ru.ts` (tipo `ModoFalhaGateway`), `contracts/{nucleo,bff,preparo,pagamento}.json`, `.env.example` (`GATEWAY_FALHA_MODE`), `README.md` (tabela nova x legada + curl), `docs/adr/0017-contratos-minimos-e-aliases.md` (registro), mais os testes novos abaixo e este brief.
- Testes adicionados: `src/server/__tests__/contratos-minimos.test.ts` (6 testes: 202/`pedidoId`, `comensalId`, fila, compensação por `recusar`, degradação por `timeout`, modo inválido e rotas legadas); `src/server/__tests__/postgres-gateway-falha.test.ts` (2 testes: persistência do modo e recusa sem débito no PostgreSQL); `e2e/contratos-minimos.spec.ts` (2 testes: fluxo dos aliases e compensação com carteira intacta, porta 3100).
- Validação executada (cadeia completa, URLs de banco escopadas só a `test:pg`): `npm run lint` OK; `npm test` 114 passed / 17 skipped (23 arquivos); `npm run test:pg` 17 passed (9 arquivos) em três PostgreSQL limpos nas portas 15433-15435; `npm run test:e2e` 12 passed; `npm run build` OK. Contêineres temporários removidos ao final; os PostgreSQL pré-existentes em 5433/5434/5435 não foram tocados.
- Decisões: ADR-017 seguida à risca — aliases somados, sem substituir `/api/...`; sem cabeçalho `comensalId`, vale a sessão JWT legada ou o comensal seed `aluno-01`; `POST /pedidos` usa prato `ref-01` do seed e preço por categoria do cardápio; modos persistidos em `gateway_falha_config`, com `timeout` reutilizando a flag booleana (retry/circuit breaker/BFF degradado) e `recusar` gerando recusa sem débito que a SAGA existente compensa (reserva liberada + pedido cancelado, sem estorno).
- Limitações: para não alterar a SAGA (fora dos caminhos permitidos), a recusa reusa o código interno `SALDO_INSUFICIENTE`; o read model mostra `statusPagamento: RECUSADO` via evento `PagamentoRecusado` e a suíte cobre o efeito observável. `npm install` gerou `package-lock.json` como artefato local, removido em seguida (manifests/lockfile versionados intactos).
- Pendências: `Concluída` depende da revisão humana do PR #1.
- Revisão e integração (orquestrador, 28/11/2026): diff revisado — aliases em arquivo próprio, sem substituir rotas legadas, sem auth nova e sem dependências; modo `recusar` com efeito observável correto (código interno `SALDO_INSUFICIENTE` registrado como limitação); suíte reproduzida — `npm run lint` OK, `npm test` 114/17 skip, `npm run test:e2e` 12/12, `npm run test:pg` 17/17 em PostgreSQL limpos e isolados, `npm run build` OK. Commit do operário `3d498cc` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`166c625`), sem conflitos.
