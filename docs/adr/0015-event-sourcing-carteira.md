# ADR-015 — Event Sourcing da carteira com snapshot a cada 10 eventos

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

O D6 exige que o saldo da carteira seja resultado do replay dos eventos do ledger, com snapshot
opcional (especificação §7.4). O ADR-006 criou o `ledger` append-only com
`CREDITO_RECARREGADO`, `DEBITO_EFETUADO` e `ESTORNO_EFETUADO`, e o ADR-008 limitou o Event
Sourcing a esse agregado financeiro. Hoje, porém, `carteiras.saldo` é atualizado por `UPDATE`
e o ledger apenas registra o `saldo_apos` — não há reconstrução.

## Opções consideradas

1. Reutilizar o `ledger` como event store — sem nova tabela nem duplicação; os tipos já
   existentes representam os eventos de domínio.
2. Criar `carteira_eventos` com envelope completo (`eventId`, `version`, `payload`), mantendo o
   ledger só como auditoria — mais fiel ao padrão, porém duplica dados e exige nova migração.
3. Snapshot: a cada 10 eventos (equilíbrio entre replay e leitura), nenhum (replay integral
   sempre) ou a cada evento (equivalente ao estado atual, sem demonstrar reconstrução).

## Decisão

Adotar a opção 1 com snapshot a cada 10 eventos:

- `ledger` é o **event store** da carteira; os tipos existentes são os eventos:
  `CREDITO_RECARREGADO` e `ESTORNO_EFETUADO` somam `valor`, `DEBITO_EFETUADO` subtrai.
  A coluna `saldo_apos` continua gravada para compatibilidade com o extrato.
- `carteiras` passa a materializar o **snapshot**: `saldo` e `snapshot_evento_id` (nova coluna,
  criada por migração idempotente). `obterCarteira()` deriva o saldo como
  `saldo_snapshot + soma dos eventos posteriores a snapshot_evento_id`.
- Ao atingir 10 eventos desde o último snapshot, a gravação compacta o estado: atualiza
  `carteiras.saldo` e `snapshot_evento_id` para o último evento, na mesma transação do evento.
- `reconstruirSaldoCarteira(usuarioId)` recalcula o saldo **do zero** a partir do ledger, regrava
  o snapshot e é exposto por `POST /api/pagamento/carteira/:usuarioId/reconstruir` com RBAC
  `gestao`. Um teste compara o saldo antes e depois do replay.
- `transacoes_carteira` permanece como projeção incremental usada pela UI — o replay não apaga
  nem reescreve o extrato; apenas reconstrói o saldo/snapshot.
- A idempotência de cobrança/estorno (ADR-006) e a unicidade de `chave_idempotencia` permanecem
  intactas; nenhum evento é duplicado por retry.

## Consequências

- O saldo passa a ser auditável e reconstruível sem depender de `UPDATE` direto em `carteiras`.
- Consultas à carteira fazem uma leitura extra do ledger após o snapshot; o snapshot a cada 10
  eventos limita esse custo.
- A migração de `snapshot_evento_id` precisa ser idempotente para bancos já existentes.
- Este é o único agregado com Event Sourcing; os demais continuam com estado + eventos de
  projeção (ADR-008).

## Registro de execução (BR-07)

- Implementado na branch `work/br-07-event-sourcing-carteira` (worktree `/tmp/opencode/ru-digital-br-07`).
- `carteiras.snapshot_evento_id` e a coluna de ordem `ledger.seq` são criadas por `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`; uma única migração (`pagamento_config.snapshot_carteira_v1`) consolida bancos já existentes por replay do ledger.
- Compactação a cada 10 eventos desde o snapshot, na transação do evento; `reconstruirSaldoCarteira()` recalcula do zero e regrava `saldo`/`snapshot_evento_id`.
- O extrato `transacoes_carteira` não é apagado nem reescrito pelo replay; ledger permanece append-only e a idempotência por `chave_idempotencia` permanece intacta.
- Endpoint `POST /api/pagamento/carteira/:usuarioId/reconstruir` com `requireAuth` + `requireRole('gestao')` registrado por `registrarRotasPagamento()`, disponível nos entry points de produção (`services/nucleo.ts` e `services/pagamento.ts`) e descrito nos contratos OpenAPI `nucleo.json`/`pagamento.json` (401/403/200/404).
