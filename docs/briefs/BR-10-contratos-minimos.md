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

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar e ao terminar; usar `Implementada — aguardando revisão/integração` até revisão/merge.
