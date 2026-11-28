# BR-14 — Roteiro do vídeo e README reprodutível (D8)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-14 — Entrega final em vídeo e documento de operação
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09 a BR-13 integrados
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 6, 9 e 10; `README.md`; `.env.example`; `docs/caos/roteiro.md`

CONTEXTO: a apresentação final é em vídeo (não há caos ao vivo nem teste de carga). O roteiro atual foca em caos; a spec pede sete blocos de vídeo com falha injetada e compensação visível.

OBJETIVO: entregar documentação de operação e roteiro de gravação alinhados à spec reduzida, sem alterar código de domínio.

PODE ALTERAR: `docs/videos/roteiro.md` (novo), `docs/caos/roteiro.md`, `README.md`, `.env.example`, `docs/explicacoes/d8-*.md`, `docs/equipe.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs; código-fonte; `docs/escopo-reduzido-oficial.md`.

DECISÕES APROVADAS: vídeo com sete blocos; falha injetada via modo `recusar`; serviço derrubado com `docker stop pagamento`; outbox/idempotência mostrados por teste; nenhum segredo versionado.
DEPENDÊNCIAS: BR-09 a BR-13 integrados.

CRITÉRIOS DE ACEITE:
- `docs/videos/roteiro.md` contém os sete blocos da Seção 9, com comandos exatos (`docker compose up --build`, `POST /admin/gateway/falha` com `recusar`, `docker stop pagamento`, teste de mensagem duplicada) e o que mostrar nos logs em cada bloco.
- README permite que uma pessoa externa suba o sistema e rode o fluxo feliz usando os caminhos da spec (`/pedidos`, `/bff/meus-pedidos`, `/cozinha/fila`), sem segredos versionados.
- `.env.example` contém todas as variáveis usadas no Compose e nos clientes HTTP.
- `npm run lint && npm test && git diff --check` permanecem verdes.

VALIDAÇÃO: leitura crítica do README e do roteiro; cadeia mínima `npm run lint && npm test && git diff --check`.

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Início: branch `work/br-14-roteiro-video`, worktree `/tmp/opencode/ru-digital-br-14`, criada da base aprovada `feat/requisitos-ru-digital` (cabb95a). Worktree limpo no início. Nenhuma alteração fora dos caminhos permitidos.
- Arquivos alterados: `docs/videos/roteiro.md` (novo, sete blocos da Seção 9), `docs/caos/roteiro.md` (Seção 0 com os aliases da spec e aviso de que a entrega é vídeo), `README.md` (quickstart com `/pedidos`, `/bff/meus-pedidos`, `/cozinha/fila`, injeção `recusar`, links para o vídeo e correção do intervalo de ADRs), `.env.example` (cabeçalho de cobertura Compose/clientes e notas de portas/senhas), `docs/explicacoes/d8-entrega-e-operacao.md` (vídeo, limites aprovados e pendências), `docs/equipe.md` (arguição) e este brief.
- Comandos/resultados: `npm run lint` OK (`tsc --noEmit` sem erros); `npm test` OK (28 arquivos e 133 testes aprovados; 10 arquivos/19 testes de PostgreSQL ignorados sem banco); `git diff --check` sem saída; `npx vitest run src/server/__tests__/saga-cenarios-forcados.test.ts -t 'mensagem duplicada'` OK (1 aprovado, 5 ignorados). Como o worktree não tinha `node_modules`, as dependências já declaradas foram instaladas com `npm install` (sem adicionar dependências); o `package-lock.json` gerado foi removido.
- Decisões: nenhuma funcionalidade nova, nenhum segredo versionado e nenhuma dependência adicionada. O comando canônico `docker stop pagamento` foi mantido no roteiro, com o nome real do contêiner no Compose (`ru-digital-web-pagamento`) e o equivalente `docker compose stop web-pagamento` para reprodutibilidade. O bloco 5 usa `{"modo":"timeout"}` para evidenciar `/health/ready` 503, pois parar o contêiner não altera a flag local do núcleo; restaura `normal` ao final. Sem caos ao vivo e sem teste de carga.
- Observações: validação feita por leitura crítica do README/roteiro e cadeia mínima verde. Nenhuma alteração em código, ADRs, `docs/agentes/` ou `docs/escopo-reduzido-oficial.md`; nenhum commit, merge, push ou limpeza de worktree.
- Pendências: a gravação efetiva do vídeo e a execução manual dos comandos com Docker dependem da equipe (a validação automatizada não substitui a gravação). Deploy em provedor externo segue pendente de decisão humana, conforme ADR-016. `Concluída` depende da revisão humana do PR #1.
- Revisão e integração (orquestrador, 28/11/2026): diff limitado a documentação permitida, sem código/ADRs/segredos; suíte reproduzida — `npm run lint` OK, `npm test` 133/19 skip, `git diff --check` OK. Commit do operário `1b589dc` integrado por merge `--no-ff` em `feat/requisitos-ru-digital` (`c84b6c0`), sem conflitos.
