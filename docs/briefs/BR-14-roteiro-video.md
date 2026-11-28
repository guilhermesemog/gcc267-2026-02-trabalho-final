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

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar e ao terminar; usar `Implementada — aguardando revisão/integração` até revisão/merge.
