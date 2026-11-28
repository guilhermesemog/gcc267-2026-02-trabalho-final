# D8 — Entrega e operação (explicação para a vitrine)

**O que foi feito:** README reprodutível (`docker compose up --build`, override de portas,
health checks, perfis de serviço e roteiro do caos), `.env.example`, badge da CI, pipeline com
lint, testes unitários, cobertura das regras de domínio (gate de 70% com `@vitest/coverage-v8`),
integração PostgreSQL, build e E2E, varredura de segredos com gitleaks e job SonarCloud
condicional a GitHub Secrets. A base também inclui licença, template de PR, ADRs 000-016,
Event Storming, C4, teste de arquitetura e este arquivo por desafio.

**Por quê:** a rubrica pede evidência para cada item: CI verde, cobertura auditável, ADRs
versionados, README que sobe do zero e explicações que a equipe consiga apresentar sem decorar
código. A meta de 70% incide sobre `src/server/contexts/**` e `src/server/saga/**` e foi atingida
com testes adicionais dos adaptadores PostgreSQL (pool simulado), sem rebaixar o limite.

**Teste do caos:** o roteiro completo está em [`docs/caos/roteiro.md`](../caos/roteiro.md):
health checks separados, falha simulada do Pagamento, compensação da SAGA, BFF degradado sem
`500`, circuit breaker, trace no Jaeger e restauração. Nenhuma conta, token ou serviço externo
real é necessário para reproduzi-lo.

**Como verificar:** badge da CI no README, `npm run test:coverage` (relatório em `coverage/`),
`npm run test:e2e`, gitleaks no workflow e [`docs/adr/`](../adr/) — em especial o ADR-016.

**Pendência explícita:** deploy em provedor externo depende de decisão humana de conta/provedor;
a ativação do SonarCloud depende da configuração dos secrets `SONAR_TOKEN` e
`SONAR_ORGANIZATION` no GitHub. Nada disso é simulado como concluído.
