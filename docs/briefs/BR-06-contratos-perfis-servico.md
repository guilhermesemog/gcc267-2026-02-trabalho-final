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

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início (28/11/2026): branch `work/br-06-contratos-perfis`, worktree `/tmp/opencode/ru-digital-br-06`, base `feat/requisitos-ru-digital` (62d7ab2). Worktree limpo no início.
- TDD: `src/server/__tests__/contratos-perfis.test.ts` escrito primeiro; falhou inicialmente com `Cannot find module '../http/app'`. Após a implementação, 8 testes passam (contratos por `JSON.parse`, validação de respostas reais com `fetch`, isolamento de rotas por perfil, 404 em produção e autorização).
- Arquivos alterados/adicionados: `server.ts` (entry point fino), `src/server/http/{app,autenticacao,validacao}.ts`, `src/server/routes/{saude,auth,pedido,pagamento,preparo,bff,saga}.ts`, `services/{nucleo,pagamento,preparo}.ts`, `contracts/{nucleo,pagamento,preparo,bff}.json`, `docker-compose.yml`, `.env.example`, `README.md`, `docs/adr/0014-perfis-servico-e-contratos-json.md`, `docs/explicacoes/d3-servicos-e-contratos.md`, além deste brief. Nenhuma dependência nova; nenhum teste existente removido/enfraquecido.
- Decisões de implementação: `nucleo` é o monólito completo (compatibilidade com E2E e suítes atuais) e mantém BFF/SAGA; `pagamento` e `preparo` expõem só o próprio contexto + health; `/api/*` desconhecido retorna 404 JSON antes do catch-all do SPA. Rotas foram extraídas sem alterar regras de domínio. Compose declara `web-nucleo`, `web-pagamento` e `web-preparo`; token emitido no núcleo é valido nos demais perfis graças a `SESSION_SECRET` e ao PostgreSQL do Pedido compartilhados.
- Validação final (cadeia completa, verde): `npm run lint`; `npm test` (19 arquivos/89 testes OK, 7 arquivos/13 testes PG pulados sem URL); `npm run test:pg` (13/13); `npm run test:e2e` (8/8); `npm run build`; `docker compose config -q`. URLs do `test:pg` escopadas somente ao comando e apontando para um stack isolado (portas 15443-15445) com nomes exclusivos, criado via override fora do worktree e removido ao final (`down -v`); containers/volumes pré-existentes não foram tocados.
- Observação: contra os PostgreSQL pré-existentes nas portas 5433/5434/5435, 2 dos 13 testes falham por estado acumulado no banco (o primeiro turno ordenado está com capacidade esgotada por execuções anteriores) — comportamento pré-existente e alheio a esta mudança; em banco limpo os 13 passam. Nenhum dado desses bancos foi alterado por esta tarefa fora da execução normal dos testes.
- Verificação de implantação isolada: três serviços web responderam `/api/health` 200 nas portas 30400/30401/30402; rotas alheias retornaram 404 nos perfis dedicados; token do núcleo autenticou carteira (pagamento) e meus-pedidos (preparo) com 200.
- Limitação documentada no ADR-014 e no README: contextos carregados em todos os processos e comunicação ainda em processo; "implantável sozinho" = container independente com rotas/configuração próprias, não isolamento total.
- Pendências: em produção, definir `SESSION_SECRET` forte. Revisão e integração concluídas abaixo.
- Revisão e integração (orquestrador, 28/11/2026): diff conferido com os limites do brief (sem `docs/agentes/`, ADRs 0000-0013, auth, dependências novas); extração de rotas e perfis revisada no código; suíte reproduzida no worktree — `npm run lint` OK, `npm test` 89/13 skip, `npm run test:e2e` 8/8, `npm run build` OK, `docker compose config -q` OK. `test:pg` contra os PostgreSQL pré-existentes falhou em 2 testes por capacidade de turno já esgotada; o mesmo comando passou 13/13 em três PostgreSQL limpos e isolados (15433-15435), criados e removidos pelo orquestrador sem tocar nos containers originais — confirmado como estado acumulado, não regressão. Commit do operário `27ca384` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`eeafd91`), sem conflitos. Status mantido em `Implementada — aguardando revisão/integração` até a revisão humana do PR #1.
