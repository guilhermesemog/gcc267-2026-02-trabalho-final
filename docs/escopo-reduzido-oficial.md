# Escopo oficial reduzido — GCC267 · Domínio D6 — Restaurante Universitário

**Versão reduzida ao que o checklist arquitetural do professor exige. Tudo que não está aqui está fora de escopo.** A apresentação final será em vídeo: não há teste de carga nem teste do caos ao vivo, mas o vídeo deve mostrar uma falha injetada e a SAGA compensando.

> Este documento é a fonte de verdade a partir de 28/11/2026. Substitui, para fins de escopo, a especificação ampliada em `docs/agentes/Especificação de Requisitos — RU Digital.md`. O código já implementado pode permanecer; os próximos passos seguem apenas este escopo.

## 0. Instruções ao agente

1. Faça o mínimo que satisfaça cada item do checklist (Seção 8). Não adicione funcionalidades, telas, papéis, notificações ou otimizações não listadas.
2. Trabalhe por desafios (D1 a D8, Seção 7), na ordem. Primeiro monólito modular, depois extração de serviços.
3. Um PR por desafio, com descrição preenchida (o que mudou, por que, como testar, padrão aplicado).
4. A equipe precisa explicar cada linha: código simples, nomes claros, sem bibliotecas desnecessárias. Toda decisão arquitetural vira um ADR curto em `docs/adr/`.
5. Nunca versionar segredos (usar `.env.example`). `main` sempre verde. Commits pequenos (Conventional Commits).
6. Entre cada desafio, escreva `docs/explicacoes/dN.md` com 10 linhas explicando o que foi feito e por quê (para a equipe estudar).

## 1. Produto em três linhas

- **Problema:** filas e falta de previsibilidade no RU.
- **Para quem:** alunos (comensais) e cozinha.
- **Transação que atravessa contextos (vira a SAGA):** o aluno pede uma refeição → reserva-se uma porção no turno → cobra-se o pagamento → o pedido é confirmado. Se o pagamento falha, a porção reservada é liberada e o pedido é cancelado.

## 2. Serviços e contextos

| Serviço | Contextos | Banco próprio | Responsabilidade |
|---|---|---|---|
| Núcleo | Pedido (+ cardápio fixo de seed) | `db_nucleo` | Criar pedido, orquestrar a SAGA, estado do pedido |
| Pagamento | Pagamento | `db_pagamento` | Cobrar e estornar (gateway simulado) |
| Preparo | Preparo | `db_preparo` | Capacidade do turno, reservar e liberar porção, fila da cozinha |
| Gateway/BFF | — | nenhum | Entrada única, timeout, circuit breaker, consulta agregada |
| Broker | — | — | RabbitMQ |

Cada serviço só acessa o próprio banco. Entre serviços: apenas eventos/comandos pelo broker e chamadas via API.

Stack sugerida (alterável por ADR): TypeScript/Node 22 (Fastify ou NestJS), PostgreSQL, RabbitMQ, Docker Compose, GitHub Actions. Qualquer linguagem serve.

## 3. Requisitos funcionais (mínimos)

- **RF-1** Listar cardápio do dia e turnos com vagas (dados de seed, sem tela de cadastro).
- **RF-2** Criar pedido (`POST /pedidos`, retorna 202 com `pedidoId`). Estados: `PENDENTE`, `CONFIRMADO`, `CANCELADO`.
- **RF-3** Consultar pedido e seu status (`GET /bff/meus-pedidos`), a partir do read model.
- **RF-4** Pagamento: cobrar um pedido (valor fixo) e estornar. Gateway simulado com falha configurável: `normal`, `recusar` ou `timeout`, via variável de ambiente ou `POST /admin/gateway/falha`.
- **RF-5** Preparo: turno com capacidade fixa de seed; reservar e liberar porção; a cozinha lista a fila de pedidos confirmados (`GET /cozinha/fila`).
- **RF-6** Autenticação: fora de escopo. Use um `comensalId` enviado no cabeçalho.

**Fora de escopo:** carteira e recarga, preços por categoria, QR code, cancelamento pelo usuário, notificação, almoço/jantar separados, cadastro pelo operador, front-end elaborado (Postman/curl ou uma página mínima bastam).

## 4. SAGA (orquestrada, no Núcleo)

| Passo | Ação | Serviço | Compensação |
|---|---|---|---|
| 1 | Criar pedido PENDENTE | Núcleo | Marcar CANCELADO |
| 2 | Reservar porção no turno | Preparo | Liberar reserva |
| 3 | Cobrar | Pagamento | Estornar |
| 4 | Confirmar pedido | Núcleo | — |

Cenários de falha com teste automatizado (apenas 3):

1. Sem vagas no turno → pedido CANCELADO, nada cobrado.
2. Pagamento recusado → libera a reserva → pedido CANCELADO.
3. Mensagem duplicada entregue duas vezes → efeito aplicado uma única vez.

O estado da SAGA é persistido na tabela `saga_pedido`. O ADR do Encontro 5 compara coreografada × orquestrada e justifica a escolha (recomendado: orquestrada, por ser mais fácil de explicar e testar).

## 5. Padrões obrigatórios, no menor escopo possível

| Padrão | Como cumprir com o mínimo |
|---|---|
| Bounded Context | Módulos Pedido, Pagamento e Preparo sem acesso cruzado a tabelas |
| Database per Service | 3 bancos PostgreSQL separados no Compose, com migrations por serviço |
| API Gateway/BFF | Um serviço simples que roteia, propaga `X-Correlation-Id` e agrega "meus pedidos" |
| Outbox | Tabela `outbox` gravada na mesma transação do dado + um relay que publica no RabbitMQ (obrigatório no Núcleo; ideal nos três serviços) |
| Idempotência | Tabela `processed_messages` com `eventId` único, usada pelos consumidores |
| SAGA | Seção 4 |
| CQRS | Uma tabela de leitura desnormalizada "pedido + status de pagamento + status de preparo", alimentada só por eventos |
| Circuit Breaker, retry, timeout | Na chamada do BFF aos serviços e do Núcleo ao Pagamento (biblioteca pronta, ex.: opossum ou Resilience4j) |
| Event Sourcing | Fora do checklist; não implementar. No máximo, mencionar em ADR como decisão adiada |
| Eventos mínimos | Envelope: `eventId`, `eventType`, `occurredAt`, `correlationId`, `aggregateId`, `payload`. `PedidoCriado` · `PorcaoReservada` · `ReservaFalhou` · `PagamentoAprovado` · `PagamentoRecusado` · `ReservaLiberada` · `PedidoConfirmado` · `PedidoCancelado` |

## 6. Requisitos não funcionais (somente os exigidos)

- Subir tudo com um comando: `docker compose up --build` (3 serviços, 3 bancos, broker, gateway), funcionando com 8 GB de RAM.
- Correlation-id em todo log (JSON), do gateway até os consumidores. Rastreio completo com OpenTelemetry/Jaeger é opcional.
- Degradação: se o Pagamento cair, o sistema continua respondendo (o pedido fica pendente/cancelado por timeout, e o BFF não devolve erro 500).
- Segredos fora do Git; `.env.example` completo.
- CI verde (GitHub Actions: build + lint + testes).
- README que sobe o sistema do zero e roda o fluxo feliz.

**Fora de escopo:** teste de carga ou de concorrência, metas de desempenho, cobertura mínima, feature flags, DLQ elaborada, OWASP, deploy em nuvem (deploy local reprodutível via Compose serve, salvo exigência contrária do professor).

## 7. Plano de entregas (enxuto)

Prazo de cada desafio: véspera do encontro seguinte, 23h59.

| Desafio | Entregar | Aceite |
|---|---|---|
| D1 (até E2) | Repositório com README e licença; `docs/equipe.md`; `docs/visao-produto.md` (Seção 1); `docs/adr/0000-registro-de-decisoes.md`; CI com build + lint | PR aberto e CI verde |
| D2 (até E3) | Monólito modular com 3 contextos (Pedido, Pagamento, Preparo); 1 fluxo ponta a ponta síncrono; Event Storming resumido (foto/tabela em `docs/dominio/`) e C4 nível 1–2 em Mermaid; testes; ADR-001 | Fluxo feliz por teste automatizado; Compose sobe o monólito |
| D3 (até E4) | Pagamento e Preparo extraídos como serviços; OpenAPI dos 2 serviços; Compose com 3 serviços + 3 bancos + gateway; ADR-002 (fronteiras) | `docker compose up` sobe tudo; chamadas via gateway |
| D4 (até E5) | RabbitMQ; Outbox + relay; consumidor idempotente; 1 evento ponta a ponta (`PagamentoAprovado` → Núcleo); ADR-003 | Teste de mensagem duplicada com efeito único; teste do Outbox |
| D5 (até E6) | SAGA completa com compensação; os 3 testes de falha; ADR-004 (coreografada × orquestrada) | Os 3 cenários passam na CI |
| D6 (até E7) | Read model CQRS alimentado por eventos; endpoint `/bff/meus-pedidos`; ADR-005 | Teste que cria um pedido e verifica a leitura agregada |
| D7 (até E8) | Circuit breaker + timeout + retry; correlation-id em todos os logs; ADR-006 | Derrubar o Pagamento não quebra o BFF (teste ou roteiro manual) |
| D8 (até E9) | README reprodutível; segredos fora do Git; roteiro do vídeo/caos; deploy local via Compose | Pessoa externa sobe o sistema só com o README |

## 8. Checklist arquitetural (rubrica) — evidência mínima

| Item | Evidência |
|---|---|
| ≥3 contextos delimitados | Módulos Pedido, Pagamento, Preparo + Event Storming |
| ≥2 serviços implantáveis sozinhos | Pagamento e Preparo no Compose |
| Database per Service | 3 bancos, migrations por serviço |
| Message broker no ar | RabbitMQ no Compose |
| API Gateway ou BFF | Serviço gateway |
| 1 SAGA completa com compensação | Seção 4 + 3 testes |
| 1 read model CQRS | Tabela de leitura + `/bff/meus-pedidos` |
| Outbox transacional | Tabela `outbox` + relay |
| Consumidor idempotente | `processed_messages` + teste |
| Timeout, retry, Circuit Breaker | Biblioteca no BFF e no Núcleo→Pagamento |
| CI verde | GitHub Actions |
| ADRs versionados | `docs/adr/` |
| Correlation-id em todo log | Middleware de logs |
| README que sobe do zero | README testado |

## 9. Roteiro do vídeo de apresentação (sugestão)

O vídeo é a entrega final: use-o para provar o checklist, não para mostrar telas.

1. (1 min) Problema, público e a transação que atravessa contextos.
2. (1 min) Diagrama da arquitetura e mapa de contextos (C4).
3. (2 min) `docker compose up` e fluxo feliz: criar pedido e vê-lo confirmado; mostrar logs com o mesmo correlation-id nos três serviços.
4. (2 min) Falha injetada: gateway de pagamento em `recusar`; mostrar a SAGA compensando (reserva liberada, pedido cancelado).
5. (1 min) Serviço derrubado: `docker stop pagamento`; o BFF continua respondendo e o circuit breaker abre. Subir de novo e mostrar a recuperação.
6. (1 min) Outbox e idempotência: mostrar o teste da mensagem duplicada passando.
7. (1 min) ADRs principais, a decisão mais difícil da equipe e o que quebrou no meio do caminho.

Todos os integrantes devem falar e saber explicar qualquer parte (o professor avalia a arguição).

## 10. Definição de pronto por PR

- [ ] Descrição do PR preenchida.
- [ ] CI verde e nenhum segredo versionado.
- [ ] Teste que prova o padrão do desafio.
- [ ] ADR criado quando houve decisão arquitetural.
- [ ] README e `.env.example` atualizados.
- [ ] Revisão de código de outro integrante.

## 11. Prompt de partida para o agente

Leia este documento. Você vai construir o RU Digital desafio por desafio, começando por D1, fazendo somente o mínimo descrito. Antes de codificar, liste tarefas, arquivos e testes de aceite do desafio. Implemente, rode testes e CI localmente e abra um PR completo. Não avance sem o desafio anterior verde. Toda decisão arquitetural vira ADR curto. Nunca versione segredos. Não adicione nada fora de escopo sem perguntar.
