# BR-07 — Event Sourcing da carteira com snapshot (D6)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-07 — Event Sourcing da carteira e replay do saldo (D6)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` (11b19f7) — aprovada em 28/11/2026; commits publicados no fork; não integrar na `main` do upstream
WORKTREES: um worktree exclusivo, criado pelo orquestrador conforme o brief primário BR-00k
REFERÊNCIAS NECESSÁRIAS: especificação §§ 7.4, 10, D6; ADR-006, ADR-008 e `docs/adr/0015-event-sourcing-carteira.md`; `src/server/contexts/pagamento.ts`; `src/server/__tests__/idempotencia-ledger.test.ts`; `server.ts`

CONTEXTO: `ledger` já é append-only com `CREDITO_RECARREGADO`, `DEBITO_EFETUADO` e `ESTORNO_EFETUADO`, mas o saldo ainda vem de `UPDATE carteiras`. ADR-015 aprovou o ledger como event store, snapshot a cada 10 eventos em `carteiras` (`saldo` + `snapshot_evento_id`) e replay explícito do saldo.

OBJETIVO: fazer o saldo da carteira ser derivado dos eventos do ledger com snapshot periódico, provando a reconstrução por replay sem quebrar idempotência, extrato ou as suítes atuais.

PODE ALTERAR: `src/server/contexts/pagamento.ts`, `server.ts` (endpoint de replay com RBAC), `src/types/ru.ts`, `src/server/__tests__/`, `e2e/`, `docs/adr/0015-event-sourcing-carteira.md` (registro), `docs/explicacoes/d6-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0014; `src/server/auth/`; regras de idempotência/ledger append-only já testadas, reserva, retirada, SAGA, cardápio, mensageria, resiliência e perfis de serviço; dependências sem ADR aprovado.

DECISÕES APROVADAS: ADR-006 (idempotência/ledger), ADR-008 (escopo do Event Sourcing restrito ao ledger), ADR-015 — ledger como event store; sinais `+` para CREDITO_RECARREGADO/ESTORNO_EFETUADO e `-` para DEBITO_EFETUADO; `carteiras.saldo` + `snapshot_evento_id` como snapshot; snapshot a cada 10 eventos; `reconstruirSaldoCarteira(usuarioId)` via `POST /api/pagamento/carteira/:usuarioId/reconstruir` com RBAC `gestao`; `transacoes_carteira` permanece como projeção incremental.
DEPENDÊNCIAS: BR-01, BR-03, BR-02, BR-05 e BR-06 integrados na base.

CRITÉRIOS DE ACEITE:
- Recarga, cobrança e estorno gravam evento no ledger na mesma transação; `carteiras.saldo` é snapshot e `obterCarteira()` deriva o saldo de snapshot + eventos posteriores.
- Snapshot é atualizado exatamente após 10 eventos desde o último (`snapshot_evento_id` aponta para o último evento compactado); teste verifica o número de eventos lidos após o snapshot.
- `reconstruirSaldoCarteira()` recalcula o saldo do zero pelo ledger e regrava o snapshot; teste compara saldo antes/depois do replay, inclusive no PostgreSQL.
- `POST /api/pagamento/carteira/:usuarioId/reconstruir` exige papel `gestao` (401/403/200 testados); extrato `transacoes_carteira` permanece íntegro.
- Nenhum `UPDATE`/`DELETE` no ledger; cobrança repetida e estorno repetido continuam idempotentes (sem novo débito/crédito).
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes em banco limpo; nenhuma suíte removida ou enfraquecida.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build`. `test:pg` requer as três `DATABASE_URL_*` apontando para PostgreSQL limpos (o orquestrador pode fornecer portas isoladas). Serviços externos simulados; sem credenciais reais.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-07-event-sourcing-carteira`, worktree `/tmp/opencode/ru-digital-br-07`, base `44c3ab0` (`feat/requisitos-ru-digital`). Diretrizes do operário lidas; ADR-015 consultado. Nenhuma edição fora dos caminhos permitidos.
- Implementação: `ledger` passou a ser o event store da carteira; `CREDITO_RECARREGADO`/`ESTORNO_EFETUADO` somam e `DEBITO_EFETUADO` subtrai. `carteiras.saldo` + `snapshot_evento_id` materializam o snapshot; `obterCarteira()` deriva saldo de snapshot + eventos posteriores; a cada 10 eventos a compactação ocorre na mesma transação do evento. `reconstruirSaldoCarteira()` recalcula do zero e regrava o snapshot; `POST /api/pagamento/carteira/:usuarioId/reconstruir` exige `gestao` (401/403/200/404). `transacoes_carteira` segue como projeção incremental; nenhum `UPDATE`/`DELETE` no ledger e nenhuma mudança na idempotência de cobrança/estorno. Sem dependências novas.
- Migração idempotente: `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` para `carteiras.snapshot_evento_id` e `ledger.seq`, mais consolidação única em `pagamento_config.snapshot_carteira_v1` para bancos já existentes (replay do ledger).
- Arquivos alterados: `src/server/contexts/pagamento.ts`, `server.ts`, `src/types/ru.ts`, `docs/adr/0015-event-sourcing-carteira.md` (registro), `docs/explicacoes/d6-cqrs-e-event-sourcing.md`, `README.md`, este brief; testes novos em `src/server/__tests__/event-sourcing-carteira.test.ts`, `src/server/__tests__/replay-carteira-http.test.ts`, `src/server/__tests__/postgres-event-sourcing.test.ts` e `e2e/z-replay-carteira.spec.ts`. Nenhum teste existente removido/enfraquecido (o arquivo E2E foi nomeado com prefixo `z-` para não reivindicar senhas antes do teste de primeiro acesso).
- TDD: testes escritos primeiro e confirmados vermelhos (métodos ausentes), depois implementados. Serviços externos seguem simulados pela flag existente `servico_indisponivel`; sem credenciais ou rede reais.
- Validação final (tudo verde): `npm run lint` (tsc sem erros); `npm test` (21 arquivos, 97 testes aprovados, 8 arquivos/15 testes de PostgreSQL ignorados sem `DATABASE_URL_*`); `npm run test:pg` (8 arquivos, 15 testes aprovados) com três PostgreSQL 16 limpos e isolados em 15433/15434/15435, URLs exportadas somente para esse comando; `npm run test:e2e` (10 testes aprovados, porta 3100); `npm run build` (Vite OK). Os containers temporários `br07-pg-*` foram removidos; os containers pré-existentes 5433/5434/5435 não foram alterados.
- CORREÇÃO DE ESCOPO (28/11/2026, aprovada pelo usuário após revisão): a rota de replay foi movida de `server.ts` para `src/server/routes/pagamento.ts`, dentro de `registrarRotasPagamento()`, com `requireAuth` + `requireRole('gestao')`. `server.ts` voltou ao entry point fino original (`iniciarServidor()`). A rota passou a ser montada por `criarApp()` nos perfis `nucleo` e `pagamento`, ou seja, também nos entry points de produção `services/nucleo.ts` e `services/pagamento.ts`. Arquivos adicionais alterados na correção: `src/server/routes/pagamento.ts`, `server.ts`, `contracts/nucleo.json`, `contracts/pagamento.json`, `src/server/__tests__/replay-carteira-http.test.ts` (agora usa `criarApp()` nos dois perfis), `src/server/__tests__/contratos-perfis.test.ts` (path nos contratos + validação 401/403/200/404), `docs/adr/0015-event-sourcing-carteira.md`, `docs/explicacoes/d6-cqrs-e-event-sourcing.md`, `README.md` e este brief. A lógica de Event Sourcing/snapshot, o extrato e as regras já testadas não foram alteradas; nenhuma dependência nova.
- Validação da correção (tudo verde): `npm run lint` (tsc sem erros); foco `replay-carteira-http.test.ts` + `contratos-perfis.test.ts` + `event-sourcing-carteira.test.ts` (17 testes aprovados); cadeia completa `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` executada novamente — `npm test`: 21 arquivos/98 testes aprovados (inclui o novo teste de contrato); `test:pg`: 3 PostgreSQL limpos em 15433/15434/15435, 8 arquivos/15 testes aprovados, containers temporários removidos e pré-existentes intactos; `test:e2e`: 10 testes aprovados na porta 3100; `build`: Vite OK. URLs do banco exportadas somente para o comando `test:pg`.
- Confirmação: `POST /api/pagamento/carteira/{usuarioId}/reconstruir` responde nos perfis `nucleo` e `pagamento` via entry de produção, e `contracts/nucleo.json` + `contracts/pagamento.json` descrevem o path com respostas 200/401/403/404.
- Limitações: nenhuma pendência técnica conhecida; sem commit, merge, push ou limpeza de worktree, e o repositório principal não foi editado.
- Pendências: apenas revisão manual/integração pelo orquestrador.
