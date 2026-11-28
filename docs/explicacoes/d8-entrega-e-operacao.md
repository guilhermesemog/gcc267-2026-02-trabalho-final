# D8 — Entrega e operação (explicação para a vitrine)

**O que foi feito:** README reprodutível (`docker compose up --build`, override de portas,
health checks, perfis de serviço, fluxo feliz e falha injetada pelos caminhos da spec reduzida),
`.env.example` completo (Compose, bancos, broker/Jaeger, `PAGAMENTO_URL`/`PREPARO_URL`, timeouts e
modo do gateway), badge da CI, pipeline com lint, testes unitários, cobertura das regras de domínio
(gate de 70% com `@vitest/coverage-v8`), integração PostgreSQL, build e E2E, varredura de segredos
com gitleaks e job SonarCloud condicional a GitHub Secrets. A base também inclui licença, template
de PR, ADRs 000-019, Event Storming, C4, teste de arquitetura e este arquivo por desafio.

**Por quê:** a rubrica pede evidência para cada item: CI verde, cobertura auditável, ADRs
versionados, README que sobe do zero e explicações que a equipe consiga apresentar sem decorar
código. A meta de 70% incide sobre `src/server/contexts/**` e `src/server/saga/**` e foi atingida
com testes adicionais dos adaptadores PostgreSQL (pool simulado), sem rebaixar o limite.

**Apresentação final:** é em vídeo, com os sete blocos da Seção 9 da spec reduzida — problema,
arquitetura, subida e fluxo feliz, falha injetada com `recusar` e compensação da SAGA, serviço
derrubado com circuito aberto e recuperação, outbox/idempotência pelo teste da mensagem duplicada e
ADRs com a decisão mais difícil. O roteiro com os comandos e o que mostrar nos logs está em
[`docs/videos/roteiro.md`](../videos/roteiro.md). **Não há caos ao vivo nem teste de carga:** a
falha é controlada e revertida ao final; nenhuma credencial real aparece na tela.

**Teste do caos:** o aprofundamento manual está em [`docs/caos/roteiro.md`](../caos/roteiro.md):
health checks separados, falha simulada do Pagamento, compensação da SAGA, BFF degradado sem
`500`, circuit breaker, trace no Jaeger e restauração. O roteiro também mostra os aliases da spec
(`/pedidos`, `/bff/meus-pedidos`, `/cozinha/fila`, `/admin/gateway/falha`).

**Como verificar:** badge da CI no README, `npm run test:coverage` (relatório em `coverage/`),
`npm run test:e2e`, gitleaks no workflow e [`docs/adr/`](../adr/) — em especial o ADR-016 para
segredos e deploy.

**Pendência explícita:** deploy em provedor externo depende de decisão humana de conta/provedor;
a ativação do SonarCloud depende da configuração dos secrets `SONAR_TOKEN` e
`SONAR_ORGANIZATION` no GitHub. Nada disso é simulado como concluído. A forma reproduzível de
operar o sistema hoje é o `docker compose up --build` documentado no README.
