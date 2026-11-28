## O quê muda

<!-- Descreva a mudança em uma ou duas frases. -->

## Por quê

<!-- Relacione com o RF/RNF, o desafio (D1-D8) e a rubrica arquitetural. -->

## Como testar

```bash
npm run lint
npm test
npm run test:pg      # se houver PostgreSQL disponível
npm run test:e2e
```

<!-- Inclua passos manuais curtos se a mudança for visível na interface. -->

## Padrão aplicado

<!-- Ex.: Bounded Context, SAGA, Idempotência, CQRS, Outbox, Circuit Breaker. -->

## ADR

<!-- Link para o ADR criado/atualizado ou "não se aplica". -->

## Checklist (DoD)

- [ ] Descrição preenchida (o quê, por quê, como testar, padrão aplicado)
- [ ] CI verde, sem segredos versionados
- [ ] Testes que provam o padrão (incluindo cenário negativo)
- [ ] ADR criado/atualizado quando houve decisão arquitetural
- [ ] README e `.env.example` atualizados quando aplicável
- [ ] `docs/explicacoes/dN-*.md` escrito quando aplicável
- [ ] Revisão de outro integrante
- [ ] Logs com `correlation-id` nos novos fluxos
