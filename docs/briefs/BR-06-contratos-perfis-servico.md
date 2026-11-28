# BR-06 — Contratos OpenAPI e implantação por perfis de serviço (D3)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-06 — Contratos OpenAPI e serviços implantáveis (D3)
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` (35b1553) — aprovada em 28/11/2026; commits publicados no fork; não integrar na `main` do upstream
WORKTREES: um worktree exclusivo, criado pelo orquestrador conforme o brief primário BR-00i
REFERÊNCIAS NECESSÁRIAS: `docs/agentes/Especificação de Requisitos — RU Digital.md` §§ 5.1, 5.3, 9, D3; ADR-003, ADR-004 e `docs/adr/0014-perfis-servico-e-contratos-json.md`; `server.ts`; `docker-compose.yml`; `e2e/`

CONTEXTO: existe um único processo Express com os contextos Pedido/Cardápio, Pagamento e Preparo, três PostgreSQL, BFF, RabbitMQ e Jaeger. ADR-014 aprovou implantação por `SERVICE_ROLE` (`nucleo`/`pagamento`/`preparo`), contratos OpenAPI em JSON e validação por `fetch`, sem novas dependências. A comunicação entre contextos continua em processo — limitação a documentar.

OBJETIVO: publicar contratos OpenAPI 3 por serviço, validá-los contra as rotas reais com `fetch`, e fazer o Compose subir três serviços web independentes por perfil, mantendo as suítes atuais verdes.

PODE ALTERAR: `server.ts`, `src/server/`, `services/` (novos entry points por perfil), `contracts/` (novos arquivos `.json`), `docker-compose.yml`, `.env.example`, `src/server/__tests__/`, `e2e/`, `docs/adr/0014-perfis-servico-e-contratos-json.md` (registro), `docs/explicacoes/d3-*.md`, `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0013; `src/server/auth/`; regras de domínio, SAGA, cardápio, mensageria e resiliência já testadas; dependências sem ADR aprovado.

DECISÕES APROVADAS: ADR-003 (BD por contexto), ADR-004 (BFF único), ADR-014 (perfis por serviço + contratos em JSON + validação via `fetch`); perfil padrão `nucleo` em desenvolvimento; nenhuma dependência nova.
DEPENDÊNCIAS: BR-01, BR-03, BR-02 e BR-05 integrados na base; nenhuma tarefa pendente.

CRITÉRIOS DE ACEITE:
- `contracts/` contém arquivos OpenAPI 3 em JSON para `nucleo`, `pagamento`, `preparo` e BFF, todos carregáveis por `JSON.parse`, descrevendo ao menos os endpoints já implementados (cardápio/pedidos/SAGA, carteira/simulação, turnos/fila/retirada, `/api/bff/*`).
- Testes de contrato com `fetch` contra o servidor de teste verificam que as respostas reais (status e campos principais) correspondem ao contrato de cada serviço.
- `SERVICE_ROLE=pagamento` e `SERVICE_ROLE=preparo` expõem somente as rotas do seu contexto e os health checks; o perfil `nucleo` mantém BFF e SAGA.
- `docker compose config -q` valida os três serviços web; subida isolada (override temporário de portas, fora do worktree) demonstra os três perfis rodando sem tocar nos PostgreSQL pré-existentes.
- A limitação "comunicação ainda em processo" está registrada no ADR-014 e no README.
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes; nenhuma suíte removida ou enfraquecida.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build && docker compose config -q`. `test:pg` requer as três `DATABASE_URL_*` (escopadas somente a esse comando). Serviços externos simulados; sem credenciais reais.

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar (branch/worktree) e ao terminar (arquivos, comandos, resultados, pendências). Usar `Implementada — aguardando revisão/integração` até revisão/merge.
