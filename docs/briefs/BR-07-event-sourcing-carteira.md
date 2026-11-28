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

PODE ALTERAR: `src/server/contexts/pagamento.ts`, `server.ts`, `src/server/http/app.ts` e `src/server/routes/pagamento.ts` (registro da rota de replay nos entry points de produção), `contracts/nucleo.json` e `contracts/pagamento.json` (contrato do endpoint), `services/` (se necessário), `src/types/ru.ts`, `src/server/__tests__/`, `e2e/`, `docs/adr/0015-event-sourcing-carteira.md` (registro), `docs/explicacoes/d6-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0014; `src/server/auth/`; regras de idempotência/ledger append-only já testadas, reserva, retirada, SAGA, cardápio, mensageria, resiliência e perfis de serviço; dependências sem ADR aprovado.

DECISÕES APROVADAS: ADR-006 (idempotência/ledger), ADR-008 (escopo do Event Sourcing restrito ao ledger), ADR-015 — ledger como event store; sinais `+` para CREDITO_RECARREGADO/ESTORNO_EFETUADO e `-` para DEBITO_EFETUADO; `carteiras.saldo` + `snapshot_evento_id` como snapshot; snapshot a cada 10 eventos; `reconstruirSaldoCarteira(usuarioId)` via `POST /api/pagamento/carteira/:usuarioId/reconstruir` com RBAC `gestao`; `transacoes_carteira` permanece como projeção incremental.
DEPENDÊNCIAS: BR-01, BR-03, BR-02, BR-05 e BR-06 integrados na base.

CRITÉRIOS DE ACEITE:
- Recarga, cobrança e estorno gravam evento no ledger na mesma transação; `carteiras.saldo` é snapshot e `obterCarteira()` deriva o saldo de snapshot + eventos posteriores.
- Snapshot é atualizado exatamente após 10 eventos desde o último (`snapshot_evento_id` aponta para o último evento compactado); teste verifica o número de eventos lidos após o snapshot.
- `reconstruirSaldoCarteira()` recalcula o saldo do zero pelo ledger e regrava o snapshot; teste compara saldo antes/depois do replay, inclusive no PostgreSQL.
- `POST /api/pagamento/carteira/:usuarioId/reconstruir` exige papel `gestao` (401/403/200 testados); extrato `transacoes_carteira` permanece íntegro.
- A rota é registrada por `registrarRotasPagamento()` e, portanto, disponível nos entry points de produção (`services/nucleo.ts` e `services/pagamento.ts`), não apenas no `server.ts` de dev/teste; o teste HTTP usa `criarApp()` (entry de produção).
- `contracts/nucleo.json` e `contracts/pagamento.json` descrevem o endpoint de replay; `npm test` valida os contratos atualizados.
- Nenhum `UPDATE`/`DELETE` no ledger; cobrança repetida e estorno repetido continuam idempotentes (sem novo débito/crédito).
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes em banco limpo; nenhuma suíte removida ou enfraquecida.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build`. `test:pg` requer as três `DATABASE_URL_*` apontando para PostgreSQL limpos (o orquestrador pode fornecer portas isoladas). Serviços externos simulados; sem credenciais reais.

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.

NOTA DO ORQUESTRADOR (28/11/2026): na revisão foi detectado que a rota de replay ficou apenas em `server.ts`, fora dos entry points de produção e dos contratos. O usuário aprovou a **ampliação de escopo** acima (caminhos e critérios adicionados) antes da integração; a correção deve ser feita pelo mesmo operário no worktree atual, sem novo branch.
