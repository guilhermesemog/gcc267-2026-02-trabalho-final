# D3 — Serviços e contratos (estado atual)

**O que foi feito:** `docker-compose.yml` sobe um PostgreSQL por contexto (`pedido_db`, `pagamento_db`, `preparo_db`) e o servidor web. As tabelas são criadas por cada contexto na subida, de forma idempotente, com fallback em memória quando não há `DATABASE_URL_*`. O BFF expõe `/api/bff/meus-pedidos` e `/api/bff/painel-turno/:turnoId`.

**Por quê:** banco por serviço impede que um contexto leia tabela de outro; o fallback em memória deixa o projeto fácil de demonstrar sem Docker.

**O que ainda falta:** contratos OpenAPI versionados, testes de contrato e serviços implantáveis sozinhos (hoje há um único container `web`). Está registrado como pendência no ADR-001 e no BR-01/BR-04.

**Como verificar:** `docker compose up --build` e `GET /api/health` (mostra `postgres` por contexto).
