# BR-13 — Circuit breaker com opossum no BFF (D7)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-13 — Biblioteca de resiliência nas consultas do BFF
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09 a BR-12 integrados
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 6 e 8; `docs/adr/0019-biblioteca-resiliencia.md`; `src/server/readmodel/bff.ts`; `src/server/clients/`; `src/server/__tests__/bff-degradado.test.ts`

CONTEXTO: ADR-019 aprovou `opossum` no BFF e no Núcleo→Pagamento; o Núcleo já usa a biblioteca em BR-11. Faltam as consultas do BFF aos serviços Pagamento e Preparo, hoje protegidas apenas pelo módulo interno.

OBJETIVO: aplicar a biblioteca aprovada nas chamadas do BFF e garantir degradação sem 500 quando um serviço cai.

PODE ALTERAR: `src/server/readmodel/bff.ts`, `src/server/clients/`, `src/server/__tests__/`, `package.json` (apenas se `opossum` ainda não estiver presente), `docs/adr/0019-*` (registro), `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0018; lógica de domínio/SAGA/cardápio/carteira; dependências além de `opossum`.

DECISÕES APROVADAS: ADR-019 — `opossum` com timeout/retry explícitos e correlation-id preservado; BFF degradado com aviso, nunca 500.
DEPENDÊNCIAS: BR-11 e BR-12 integrados.

CRITÉRIOS DE ACEITE:
- Consultas do BFF a Pagamento/Preparo usam circuit breaker da biblioteca com estados observáveis em teste.
- Com Pagamento fora, `/bff/meus-pedidos` responde 200 com aviso de degradação; sem erro 500.
- Correlation-id continua presente nos logs JSON das chamadas e dos eventos.
- Testes novos cobrem aberto → meio-aberto → fechado; suítes existentes permanecem verdes.

VALIDAÇÃO: `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build`.

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar e ao terminar; usar `Implementada — aguardando revisão/integração` até revisão/merge.
