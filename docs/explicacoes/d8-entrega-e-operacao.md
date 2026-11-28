# D8 — Entrega e operação (explicação para a vitrine)

**O que foi feito:** README reprodutível (Docker Compose ou `npm install && npm run dev`), `.env.example`, CI com lint, testes unitários, integração PostgreSQL, build e E2E, licença, template de PR, ADRs 000-009, Event Storming, C4, teste de arquitetura e este arquivo por desafio.

**Por quê:** a rubrica pede evidência para cada item: CI verde, ADRs versionados, README que sobe do zero e explicações que a equipe consiga apresentar sem decorar código.

**Teste do caos:** o roteiro completo ainda será escrito no BR-03/BR-04; hoje o cenário disponível é a simulação de indisponibilidade do Pagamento pelo painel de gestão.

**Como verificar:** badge de CI no README, `npm run test:e2e` e `docs/adr/`.
