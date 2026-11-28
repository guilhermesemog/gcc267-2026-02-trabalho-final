# Roteiro de caos — resiliência e observabilidade (BR-03 / D7 / ADR-011)

Objetivo: provar, com serviços externos simulados, que uma falha do Pagamento é compensada
pela SAGA, que o BFF responde degradado sem `500`, que os health checks separam os contextos
e que um trace cobre a SAGA completa no Jaeger. Nenhuma dependência nova é necessária.

> **D8 / BR-14:** a apresentação final é em **vídeo** ([roteiro completo](../videos/roteiro.md)),
> sem caos ao vivo e sem teste de carga. Este arquivo continua sendo o aprofundamento manual do
> D7; para a gravação, use os aliases da spec reduzida da Seção 0 abaixo. Nenhuma credencial real
> é usada — o gateway é simulado e os modos são `normal`, `recusar` e `timeout`.

## 0. Aliases da spec reduzida (caminhos usados no vídeo)

Os quatro caminhos exigidos pela spec são aliases das rotas `/api/...` ([ADR-017](../adr/0017-contratos-minimos-e-aliases.md)):

| Spec reduzida | Legada equivalente | Uso neste roteiro |
|---|---|---|
| `POST /pedidos` | `POST /api/saga/fazer-pedido` | criar pedido (202 + `pedidoId`) |
| `GET /bff/meus-pedidos` | `GET /api/bff/meus-pedidos` | ler desfecho/read model |
| `GET /cozinha/fila` | `GET /api/preparo/fila` | ver a fila da cozinha |
| `POST /admin/gateway/falha` | `POST /api/pagamento/simulacao-falha` | injetar `normal`/`recusar`/`timeout` |

Sequência mínima do fluxo feliz (sem token, `comensalId` no cabeçalho):

```bash
curl -sS -X POST http://127.0.0.1:3000/admin/gateway/falha \
  -H 'Content-Type: application/json' -d '{"modo":"normal"}'
curl -i -sS -X POST http://127.0.0.1:3000/pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/bff/meus-pedidos -H 'comensalId: aluno-01'
curl -sS http://127.0.0.1:3000/cozinha/fila
```

Para a compensação visível no vídeo, troque o primeiro comando por `{"modo":"recusar"}` antes do
`POST /pedidos` e confira no read model: `statusPedido: CANCELADO`, `statusPagamento: RECUSADO`,
`statusPreparo: liberado`, sem débito e, portanto, sem estorno. Restaure com `{"modo":"normal"}`.
As seções abaixo detalham a mesma falha com o circuito do Pagamento (`timeout`/indisponibilidade),
inclusive o trace no Jaeger.

## Pré-condições

```bash
npm install
npm run dev            # ou: docker compose up --build
```

Com o Compose, o Jaeger all-in-one está em `http://localhost:16686` e o coletor OTLP/HTTP
em `http://localhost:4318/v1/traces` (`TRACING_ENABLED=true` por padrão no Compose).
Fora do Compose, habilite com `TRACING_ENABLED=true OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318`.

## 1. Health checks separados

```bash
curl -i http://127.0.0.1:3000/health/live    # 200, { status: 'ok', service: 'ru-digital' }
curl -i http://127.0.0.1:3000/health/ready   # 200, contexts.pedido/pagamento/preparo = up
curl -i http://127.0.0.1:3000/api/health     # contrato legado mantido
```

`/health/live` não consulta banco; `/health/ready` consulta cada contexto e reflecte o
circuito do Pagamento.

## 2. Falha simulada do Pagamento (serviço externo simulado)

Pela interface: gestor → **Comandas & SAGA** → *Simular indisponibilidade*.
Pela API (substitua o token pelo de um gestor logado):

```bash
curl -X POST http://127.0.0.1:3000/api/pagamento/simulacao-falha \
  -H 'Authorization: Bearer <TOKEN_GESTOR>' -H 'content-type: application/json' \
  -d '{"indisponivel":true}'
```

Efeitos esperados:

1. `GET /health/ready` → `503`, com `contexts.pagamento.status = degraded` e os demais `up`.
2. Um aluno faz um pedido: a SAGA reserva a porção, a cobrança falha (3 tentativas com
   backoff+jitter, todas idempotentes pela mesma chave), libera a reserva e cancela a comanda.
   A resposta é `503` com `codigoErro: SERVICO_INDISPONIVEL` e `execucao.statusFinal = COMPENSADA`.
3. `GET /api/bff/meus-pedidos` do aluno → `200` com `degradado: true` e `aviso` mencionando
   Pagamento; **nunca** `500`. O campo `pedidos` permanece presente para a UI.
4. Logs JSON no stdout, todos com `service`, `level`, `correlationId` e `orderId`, por
   exemplo `evento.dominio` (`PagamentoRecusado`, `ReservaLiberada`, `PedidoCancelado`) e
   `bff.degradado`. O header `x-correlation-id` da resposta é o mesmo dos logs.
5. Após 5 falhas consecutivas de cobrança, o circuito abre: novas sagas são compensadas
   sem chamar o Pagamento (`pagamento.circuito` com `Circuit breaker "pagamento" aberto`).
   Após 30 s, uma única chamada em meio-aberto é tentada; sucesso fecha o circuito, falha o reabre.

## 3. Trace ponta a ponta no Jaeger

Com o Pagamento restaurado (`{"indisponivel":false}`), faça um pedido normalmente e abra
`http://localhost:16686`. Selecione `service = ru-digital` e procure a operação mais recente.
O trace deve conter:

- `http POST /api/saga/fazer-pedido` (span raiz do middleware);
- `saga.fazer-pedido` com os atributos `correlation.id` (= `SAGA-####`) e `order.id`;
- `pagamento.cobrarPedido` como filho, com o mesmo `traceId`.

O envio usa `fetch` para o endpoint OTLP/HTTP; falha de telemetria nunca derruba a requisição.

## 4. Restauração

```bash
curl -X POST http://127.0.0.1:3000/api/pagamento/simulacao-falha \
  -H 'Authorization: Bearer <TOKEN_GESTOR>' -H 'content-type: application/json' \
  -d '{"indisponivel":false}'
```

O circuito volta ao estado fechado automaticamente após a sonda em meio-aberto (ou ao
reiniciar o processo). Sem REST, confirme `GET /health/ready` → `200`.

## Automação equivalente

```bash
npm run lint && npm test && npm run test:pg && npm run test:e2e
```

Os arquivos `src/server/__tests__/resiliencia.test.ts`, `observabilidade.test.ts`,
`health.test.ts`, `bff-degradado.test.ts`, `saga-resiliencia.test.ts`, `tracing.test.ts` e
`e2e/sistema.spec.ts` cobrem circuito fechado → aberto → meio-aberto, retry idempotente,
BFF degradado, logs estruturados, health checks e o trace da SAGA.
