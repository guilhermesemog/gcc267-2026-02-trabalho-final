# D6 — CQRS e Event Sourcing (explicação para a vitrine)

**O que foi feito:** read model desnormalizado em `readmodel.pedidos`, alimentado somente por eventos; `GET /api/bff/meus-pedidos` e `GET /api/bff/painel-turno/:turnoId` devolvem, em uma consulta, pedido + pagamento + preparo. `POST /api/bff/reconstruir` apaga a projeção e reaplica o event store. No Pagamento, `ledger` é append-only (`CREDITO_RECARREGADO`, `DEBITO_EFETUADO`, `ESTORNO_EFETUADO`).

**Por quê:** consultas de tela não devem exigir três bancos; o replay prova que a projeção é derivada dos eventos, não estado duplicado sem origem. Event Sourcing ficou restrito ao ledger por ser o agregado que exige auditabilidade financeira.

**Evidência:** testes unitários e SQL comparam o estado antes e depois de `limparReadModel()` + `reconstruirReadModel()`, e também o saldo da carteira antes/depois de `reconstruirSaldoCarteira()`.

**Carteira (BR-07 / ADR-015):** o próprio `ledger` é o event store: `CREDITO_RECARREGADO`/`ESTORNO_EFETUADO` somam e `DEBITO_EFETUADO` subtrai. `carteiras.saldo` é o snapshot, acompanhado de `snapshot_evento_id`; `obterCarteira()` deriva o saldo de snapshot + eventos posteriores e compacta a cada 10 eventos na mesma transação do evento. `POST /api/pagamento/carteira/:usuarioId/reconstruir` (papel `gestao`) recalcula o saldo do zero por replay sem apagar o extrato (`transacoes_carteira` continua como projeção incremental).

**Pendência:** o barramento ainda é em processo (BR-01). O endpoint de replay é registrado por `registrarRotasPagamento()` e, portanto, está disponível nos entry points de produção (`services/nucleo.ts` e `services/pagamento.ts`) e nos contratos OpenAPI correspondentes.
