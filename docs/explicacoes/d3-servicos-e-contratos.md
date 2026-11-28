# D3 — Serviços e contratos (estado atual)

**O que foi feito:** `docker-compose.yml` sobe um PostgreSQL por contexto (`pedido_db`, `pagamento_db`, `preparo_db`), RabbitMQ, Jaeger e **três serviços web independentes** — `web-nucleo` (perfil `nucleo`, porta 3000), `web-pagamento` (perfil `pagamento`, porta 3001) e `web-preparo` (perfil `preparo`, porta 3002). Os perfis `pagamento` e `preparo` montam somente as rotas do seu contexto mais os health checks; `nucleo` mantém o monólito completo (incluindo BFF e SAGA) para preservar as suítes atuais (ADR-014). Os contratos OpenAPI 3 vivem em `contracts/{nucleo,pagamento,preparo,bff}.json` e são validados contra respostas reais por `fetch` em `src/server/__tests__/contratos-perfis.test.ts`.

**Por quê:** banco por serviço impede que um contexto leia tabela de outro; o fallback em memória deixa o projeto fácil de demonstrar sem Docker. JSON foi escolhido para os contratos para que possam ser lidos por `JSON.parse`, sem nova dependência.

**Limitação:** os contextos continuam carregados em todos os processos e a comunicação entre eles permanece em processo. "Implantável sozinho" é container independente com configuração e rotas próprias, não isolamento total. Os tokens são emitidos no núcleo e validados nos demais perfis; por isso os três contêineres compartilham `SESSION_SECRET` e o banco do Pedido.

**Como verificar:** `docker compose config -q` valida os três serviços web; com o stack no ar, `GET /api/health` em cada porta mostra `postgres` por contexto. Sem Docker, `npm test` inclui os testes de contrato/perfis em portas efêmeras.
