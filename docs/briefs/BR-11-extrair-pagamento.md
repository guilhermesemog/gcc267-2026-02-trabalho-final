# BR-11 — Extrair o serviço Pagamento (D3)

Execute somente a tarefa descrita abaixo. Siga `docs/agentes/diretrizes-operario.md`.
Não procure outros briefs ou documentos de marcos.

TAREFA: BR-11 — Serviço Pagamento com API própria e cliente HTTP no Núcleo
REPOSITÓRIO-FONTE: este repositório (`ru-digital`)
BRANCH-BASE: `feat/requisitos-ru-digital` — aprovada, com BR-09 e BR-10 integrados
WORKTREE: a criar pelo orquestrador com brief primário próprio
REFERÊNCIAS NECESSÁRIAS: `docs/escopo-reduzido-oficial.md` §§ 2, 4, 8; `docs/adr/0018-extracao-servicos-http.md`; `docs/adr/0019-biblioteca-resiliencia.md`; `src/server/saga/fazerPedidoSaga.ts`; `src/server/http/app.ts`; `services/`; `docker-compose.yml`

CONTEXTO: hoje os perfis carregam todos os contextos e a SAGA chama `pagamentoContext` em processo. ADR-018 aprovou extração com cliente HTTP quando `PAGAMENTO_URL` existe e fallback local quando não existe. ADR-019 aprovou `opossum` como biblioteca de circuit breaker.

OBJETIVO: fazer o Pagamento operar como serviço independente no Compose, com o Núcleo cobrando/estornando por API e preservando idempotência e compensações.

PODE ALTERAR: `src/server/clients/` (novo), `src/server/saga/`, `src/server/routes/`, `src/server/http/app.ts`, `src/server/contexts/pagamento.ts`, `services/`, `docker-compose.yml`, `.env.example`, `package.json` (somente dependência `opossum` aprovada), `contracts/pagamento.json`, `src/server/__tests__/`, `e2e/`, `docs/adr/0018-*` e `docs/adr/0019-*` (registros), `README.md`, e o registro deste brief.
NÃO ALTERAR: `docs/agentes/`; ADRs 0000-0017; regras de idempotência/ledger/cardápio/reserva/retirada; autenticação; dependências além de `opossum`.

DECISÕES APROVADAS: ADR-018 (URLs `PAGAMENTO_URL`/`PREPARO_URL`, fallback local, mesmas chaves de idempotência, eventos via outbox); ADR-019 (`opossum` no Núcleo→Pagamento); modos de falha `normal/recusar/timeout` da spec.
DEPENDÊNCIAS: BR-09 e BR-10 integrados. BR-12 (Preparo) virá depois.

CRITÉRIOS DE ACEITE:
- Com `PAGAMENTO_URL` definida, a SAGA cobra e estorna por HTTP no serviço Pagamento; sem a variável, usa a função local (suítes atuais continuam verdes).
- `paymentAttemptId` continua igual ao `correlationId`; mensagem duplicada e estorno repetido não duplicam efeito.
- Modo `recusar` no gateway faz a SAGA liberar a reserva e cancelar o pedido; modo `timeout` é tratado por timeout/retry/circuit breaker sem 500 no BFF.
- Compose sobe `web-pagamento` com banco próprio e o Núcleo aponta para ele; `docker compose config -q` válido.
- `npm run lint && npm test && npm run test:pg && npm run test:e2e && npm run build` permanecem verdes; nenhuma suíte removida.

VALIDAÇÃO: cadeia completa com `test:pg` em bancos limpos isolados; serviços externos simulados; sem credenciais reais.

STATUS: Aprovado — aguardando início
REGISTRO DE EXECUÇÃO: preencher ao iniciar e ao terminar; usar `Implementada — aguardando revisão/integração` até revisão/merge.
