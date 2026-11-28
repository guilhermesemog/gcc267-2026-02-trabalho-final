# D7 — Resiliência e observabilidade (estado atual)

**O que foi feito até agora:** healthcheck `/api/health` mostra o modo de persistência e o estado de cada banco; a falha de Pagamento pode ser simulada pelo perfil de gestão e a SAGA compensa corretamente. O `correlationId` é persistido em comandas, carteira, fila e eventos.

**Por quê:** já é possível demonstrar compensação ao vivo, mesmo sem circuit breaker — a simulação é determinística e não derruba o processo.

**O que falta:** `/health/live` e `/health/ready`, circuit breaker, retry com backoff, timeouts, logs JSON com `correlationId` em toda requisição e traces no Jaeger. Tudo isso está no brief `BR-03`.

**Como verificar:** `POST /api/pagamento/simulacao-falha` (gestão) e um pedido de aluno; a resposta deve ser 422/503 com compensação registrada na auditoria SAGA.
