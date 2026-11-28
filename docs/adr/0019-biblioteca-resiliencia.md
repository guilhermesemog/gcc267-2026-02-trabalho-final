# ADR-019 — Biblioteca de resiliência (opossum)

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

O checklist da spec reduzida pede circuit breaker, retry e timeout com **biblioteca pronta** no
BFF e no Núcleo→Pagamento. A implementação atual (ADR-011) é própria, testada e sem dependência
nova.

## Opções consideradas

1. Adicionar `opossum` (leve, focado em circuit breaker) e usá-lo nos dois pontos obrigatórios.
2. Manter o módulo interno e alegar equivalência.
3. Adotar uma biblioteca maior (Resilience4j/Fastify plugins), mais peso e curva de explicação.

## Decisão

Adotar a opção 1. `opossum` passa a proteger as chamadas HTTP do Núcleo ao Pagamento (extração
ADR-018) e as consultas do BFF aos serviços. Timeout e retry com backoff permanecem explícitos e
registrados no ADR; o correlation-id continua propagado nos logs JSON e na degradação do BFF.
O módulo interno pode ficar como fallback para testes e para o modo sem URLs de serviço.

## Consequências

- Nova dependência de produção, justificada por requisito explícito do checklist.
- Os estados do circuito passam a ser observáveis pela biblioteca; os testes existentes de
  degradação são adaptados, não removidos.
- Nenhuma telemetria paga ou serviço externo é introduzido.
