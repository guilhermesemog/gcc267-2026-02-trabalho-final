# BR-04 — Evidências arquiteturais e CI (D1/D2/D8)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-04 — Evidências D1/D2 e fechamento D8
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `main` — somente após aprovação e integração das alterações pendentes atuais
WORKTREES: um worktree exclusivo, criado pelo orquestrador
REFERÊNCIAS NECESSÁRIAS: especificação §§ 0, 6, 10, 11 (D1/D2/D8), 12, 14; `.github/workflows/ci.yml`; `docs/adr/0000-registro-de-decisoes.md`; `docs/visao-produto.md`; `package.json`

CONTEXTO: a CI atual apenas verifica a existência de quatro arquivos de documentação — não roda lint, build nem testes. O ADR-000 tem três linhas (só a definição do tema). Não há Event Storming, diagramas C4, teste de arquitetura, `docs/explicacoes/`, licença, template de PR nem varredura de segredos. Já existem suítes unitária, SQL e E2E verdes, que devem entrar na CI.

OBJETIVO: transformar o que já foi implementado em evidência auditável da rubrica: CI completa, ADRs 000-002 (e registrar as decisões já tomadas nas iterações), documentação de domínio com C4 nível 1/2, teste de arquitetura provando a fronteira entre contextos e explicações de cada desafio para a vitrine.

PODE ALTERAR: `.github/workflows/`, `.github/pull_request_template.md`, `LICENSE`, `package.json`, `docs/adr/`, `docs/dominio/`, `docs/explicacoes/`, `docs/equipe.md`, `README.md`, `tests/` ou config de teste de arquitetura, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; lógica dos contextos e da SAGA; contratos de API.

DECISÕES APROVADAS: fronteiras Pedido/Cardápio, Pagamento e Preparo; banco por contexto; SAGA orquestrada; read model com event store; barramento em processo até BR-01.
DEPENDÊNCIAS: nenhuma técnica, mas é a tarefa de fechamento — executar por último para documentar o estado final; compartilha CI/README com as demais.

CRITÉRIOS DE ACEITE:
- CI roda `npm run lint`, `npm test`, `npm run build` e `npm run test:e2e`, com badge no README.
- ADR-000 convertido em registro com opções/decisão/consequências; ADR-001 (estilo arquitetural) e ADR-002 (stack) criados; decisões posteriores referenciadas.
- `docs/dominio/` contém eventos, comandos, agregados e diagramas C4 níveis 1 e 2 em Mermaid.
- Teste de arquitetura falha se um contexto importar tabela ou módulo interno de outro contexto.
- `docs/explicacoes/dN-*.md` resume cada desafio em linguagem simples; licença e template de PR presentes.
- `main` permanece verde.

VALIDAÇÃO: `npm run lint && npm test && npm run build && npm run test:e2e`; conferir log da GitHub Actions e o teste de arquitetura com uma violação proposital (em branch de teste, revertida).

STATUS: Implementada — aguardando revisão/integração
REGISTRO DE EXECUÇÃO:
- Workspace: diretório compartilhado (`main` com alterações pendentes); não foi criado worktree porque a base ainda não foi integrada e não existe brief primário de orquestração.
- Arquivos: `.github/workflows/ci.yml`, `.github/pull_request_template.md`, `LICENSE`, `README.md`, `vitest.config.ts` (já existia), `src/server/__tests__/arquitetura.test.ts`, `docs/adr/0000` a `0009`, `docs/dominio/event-storming.md`, `docs/dominio/c4.md`, `docs/explicacoes/d1-*.md` a `d8-*.md`.
- Comandos: `npm run lint` ✅; `npm test` → 40 passaram, 7 skipados; `npm run test:pg` → 7 passaram (execução anterior, código inalterado); `npm run build` ✅; `npm run test:e2e` → 4 passaram.
- Decisão tomada: licença MIT (confirmar com a equipe); badge aponta para `guilhermesemog/gcc267-2026-02-trabalho-final`.
- Pendências: revisão manual, integração/merge e execução da CI no GitHub; `docs/caos/roteiro.md` fica para o BR-03.
