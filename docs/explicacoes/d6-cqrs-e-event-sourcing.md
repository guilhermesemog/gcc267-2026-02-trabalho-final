# D6 — CQRS e Event Sourcing (explicação para a vitrine)

**O que foi feito:** read model desnormalizado em `readmodel.pedidos`, alimentado somente por eventos; `GET /api/bff/meus-pedidos` e `GET /api/bff/painel-turno/:turnoId` devolvem, em uma consulta, pedido + pagamento + preparo. `POST /api/bff/reconstruir` apaga a projeção e reaplica o event store. No Pagamento, `ledger` é append-only (`CREDITO_RECARREGADO`, `DEBITO_EFETUADO`, `ESTORNO_EFETUADO`).

**Por quê:** consultas de tela não devem exigir três bancos; o replay prova que a projeção é derivada dos eventos, não estado duplicado sem origem. Event Sourcing ficou restrito ao ledger por ser o agregado que exige auditabilidade financeira.

**Evidência:** testes unitários e SQL comparam o estado antes e depois de `limparReadModel()` + `reconstruirReadModel()`.

**Pendência:** o barramento ainda é em processo (BR-01); o saldo da carteira ainda é coluna calculada, não soma de eventos com snapshot.
