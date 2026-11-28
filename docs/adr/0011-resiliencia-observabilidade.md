# ADR-011 — Política de resiliência e observabilidade (versão leve)

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

RNF-03/04/05 e o desafio D7 exigem circuit breaker, retry, timeout, health checks separados,
`correlation-id` em todos os logs, rastreio ponta a ponta e BFF degradado. Não há SDK de
OpenTelemetry instalado. O ADR-009 já registra sessão/HMR; a referência a "ADR-009" no BR-03
estava incorreta e foi substituída por este ADR.

## Opções consideradas

1. SDK OpenTelemetry + Jaeger: spans automáticos e integração pronta, mas novas dependências e
   mais abstrações para a vitrine.
2. Implementação leve, sem novas dependências: `withTimeout`, `retry` com backoff e jitter,
   circuit breaker próprio com estados e métricas, middleware de log JSON com `correlation-id`,
   propagação do `correlation-id` nas chamadas internas, spans enviados ao Jaeger por
   OTLP/HTTP com `fetch`, `/health/live` e `/health/ready`, e BFF degradado.
3. Apenas health checks e logs estruturados — não cobre circuit breaker nem rastreio.

## Decisão

Adotar a opção 2. Jaeger *all-in-one* entra no `docker compose`; o envio de spans usa OTLP/HTTP
simples, controlado por `TRACING_ENABLED`, sem SDK. Premissas registradas para validação: timeout
de 2 s nas chamadas síncronas, até 3 tentativas com backoff exponencial e jitter apenas em
operações idempotentes, circuit breaker que abre após 5 falhas consecutivas, fica aberto por 30 s
e tenta uma chamada em meio-aberto. `/api/health` permanece compatível.

## Consequências

- Nenhuma dependência nova; logs e traces compartilham o mesmo `correlation-id`.
- Com Pagamento indisponível, a saga compensa e o BFF responde com aviso de degradação, não 500.
- Os limiares acima são premissas explícitas, ajustáveis sem mudança de arquitetura; se a equipe
  quiser instrumentação automática no futuro, este ADR deve ser revisto.
