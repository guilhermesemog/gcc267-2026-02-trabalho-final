# Especificação de Requisitos — RU Digital

**Disciplina:** GCC267 — Projeto Integrador I (2026/2, Turma 14A) · **Domínio:** D6 — Restaurante Universitário (Pedido · Pagamento · Preparo)

**Finalidade deste documento:** servir de briefing completo para um agente de código (ou para a equipe) construir o projeto do zero até a apresentação final, cumprindo o checklist arquitetural do professor, que é a rubrica da disciplina.

---

## 0. Instruções ao agente (ler primeiro)

1. Este projeto é avaliado por **arquitetura distribuída real**, não por quantidade de telas. Priorize, nesta ordem: fronteiras corretas, consistência entre serviços, resiliência, testes e documentação. Interface é secundária (pode ser só API + uma página simples).
2. Trabalhe **por desafios (D1 a D8)**, na ordem da Seção 11. Não antecipe microsserviços: **primeiro monólito modular com 3+ contextos, depois extração** (regra do professor: fronteira primeiro, processo depois).
3. **Um PR por desafio**, com descrição preenchida (o que muda, por que, como testar, qual padrão foi aplicado). PR com descrição vazia perde nota.
4. A equipe precisa **explicar cada linha** na vitrine (o professor pergunta o porquê). Portanto: código simples, nomes claros, comentários que expliquem **decisões**, e um ADR para cada escolha relevante. Evite abstrações desnecessárias e bibliotecas "mágicas".
5. **Nenhum segredo versionado**, nunca. Use `.env.example` e variáveis de ambiente.
6. `main` sempre verde. Todo commit relevante passa na CI.
7. Commits pequenos e frequentes, mensagens no padrão Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `ci:`). Um commit gigante no último dia conta contra a equipe.
8. Sempre que houver ambiguidade, escolha a opção mais simples que satisfaça o checklist e registre a decisão em ADR.
9. Entregue junto com cada desafio um arquivo `docs/explicacoes/dN-<tema>.md` (1 página) explicando em linguagem simples o que foi feito e por quê, para a equipe estudar para a vitrine.

---

## 1. Visão do produto

**Problema:** filas longas no RU, pouca previsibilidade de demanda, cobrança e controle de refeições manuais, e a cozinha sem visibilidade antecipada do que será consumido.

**Solução:** o aluno consulta o cardápio do dia, **reserva e paga a refeição antecipadamente** para um turno de retirada, e a cozinha recebe os pedidos já confirmados e pagos, organizados por turno. O aluno acompanha o status do pedido e retira a refeição com um QR code.

**Público:** alunos (principal), servidores e visitantes (preços diferentes), equipe da cozinha, e operador/administrador do RU.

**Transação que atravessa contextos (núcleo da SAGA):**

> Criar pedido → reservar porção no turno (Preparo) → cobrar (Pagamento) → confirmar pedido → liberar para a cozinha. Se o pagamento falha, **libera a porção reservada e cancela o pedido**. Se a cozinha esgota ou cancela o turno depois do pagamento, **estorna o pagamento e cancela o pedido**.

---

## 2. Atores e papéis

| Ator | Descrição |
| --- | --- |
| Comensal | Aluno, servidor ou visitante que faz pedidos |
| Cozinha | Visualiza fila de preparo e marca andamento do preparo |
| Operador do RU | Cadastra cardápio, capacidade por turno e preços |
| Sistema de pagamento (simulado) | Gateway fake com falhas configuráveis |
| Professor (teste do caos) | Derruba um serviço ao vivo na apresentação final |

---

## 3. Contextos delimitados e serviços

| Contexto | Responsabilidade | Dono dos dados | Destino |
| --- | --- | --- | --- |
| **Pedido** | Ciclo de vida do pedido, orquestração da SAGA, regras de preço | pedidos, itens, estado da saga | Serviço **Núcleo** (core) |
| **Cardápio** | Pratos, cardápio do dia, preços por categoria de comensal | cardápio | Núcleo (módulo) |
| **Pagamento** | Cobrança, estorno, saldo/créditos do RU, idempotência de cobrança | pagamentos, carteira, ledger | **Serviço Pagamento** |
| **Preparo** | Capacidade por turno, reserva de porções, fila da cozinha, status de preparo, retirada | turnos, reservas, tickets | **Serviço Preparo** |
| **Notificação** (opcional/bônus) | Avisos ao comensal (log/e-mail simulado) | nenhum | Consumidor de eventos |

**Regra de ouro:** cada serviço tem **seu próprio banco** (Database per Service). Nenhum serviço lê tabela de outro. Comunicação apenas por API síncrona (consultas pontuais) ou **eventos** (fluxo de negócio).

---

## 4. Requisitos funcionais

### 4.1 Cardápio (Núcleo)

- **RF-01** O operador cadastra pratos (nome, descrição, tipo: principal, vegetariano, vegano, sobremesa).
- **RF-02** O operador monta o cardápio de uma data e refeição (almoço ou jantar) com os pratos disponíveis.
- **RF-03** O operador define o preço da refeição por categoria de comensal (aluno, servidor, visitante).
- **RF-04** O comensal consulta o cardápio do dia e os turnos com vagas disponíveis.

### 4.2 Pedido (Núcleo)

- **RF-05** O comensal cria um pedido escolhendo data, refeição, turno de retirada e opção de prato.
- **RF-06** O pedido tem estados: `PENDENTE`, `PORCAO_RESERVADA`, `PAGO`, `CONFIRMADO`, `EM_PREPARO`, `PRONTO`, `RETIRADO`, `CANCELADO`, `FALHOU`.
- **RF-07** O pedido guarda o motivo do cancelamento (pagamento recusado, sem vagas, cancelado pelo usuário, turno cancelado).
- **RF-08** O comensal cancela o pedido até X minutos antes do turno; se já pago, dispara estorno (compensação).
- **RF-09** O comensal consulta seus pedidos e o status em tempo quase real (via read model, ver RF-20).
- **RF-10** Ao confirmar, o sistema gera um **código de retirada** (QR/texto) único por pedido.

### 4.3 Pagamento (Serviço Pagamento)

- **RF-11** Cobrar um pedido por: saldo de créditos do RU, ou meio externo simulado (PIX/cartão fake).
- **RF-12** O comensal recarrega créditos (simulado).
- **RF-13** Estornar um pagamento (compensação da SAGA), devolvendo ao saldo ou ao meio original.
- **RF-14** Gateway simulado com **falha injetável** (recusa, timeout, lentidão) via variável de ambiente ou endpoint administrativo, para testes e para o teste do caos.
- **RF-15** Toda cobrança é **idempotente** por `orderId` + `paymentAttemptId`: repetir o comando não cobra duas vezes.
- **RF-16** Registro contábil imutável (ledger) de créditos, débitos e estornos.

### 4.4 Preparo (Serviço Preparo)

- **RF-17** O operador define a capacidade de porções por turno (ex.: 11h30–12h00: 150 porções).
- **RF-18** Reservar porção em um turno (com expiração da reserva, ex.: 10 min, se não for paga) e liberar reserva (compensação).
- **RF-19** A cozinha vê a fila de preparo por turno e marca `EM_PREPARO` e `PRONTO`; o balcão marca `RETIRADO` validando o código.
- **RF-20** Impedir retirada duplicada do mesmo código.

### 4.5 Consulta agregada (CQRS)

- **RF-21** **Read model** "Meus pedidos" e "Painel do turno": projeção alimentada **somente por eventos** de Pedido, Pagamento e Preparo, em um armazenamento próprio otimizado para leitura (ex.: tabela desnormalizada ou Redis). Uma única consulta devolve pedido + status de pagamento + status de preparo.
- **RF-22** O read model é **reconstruível por replay** dos eventos (ver Seção 7.4).

### 4.6 Notificação (bônus)

- **RF-23** Ao confirmar, ficar pronto ou cancelar, o comensal recebe aviso (log estruturado simulando e-mail/push).

### 4.7 Acesso

- **RF-24** Autenticação simples via JWT (login simulado com usuários de seed), com papéis `COMENSAL`, `COZINHA`, `OPERADOR`.
- **RF-25** Todas as chamadas externas entram por **API Gateway ou BFF** (ver 5.3). Clientes nunca falam direto com os serviços internos.

---

## 5. Arquitetura-alvo

### 5.1 Visão geral

```
Cliente (web simples/CLI/Postman)
        |
   API Gateway / BFF  (JWT, roteamento, agregação, timeout)
   |            |              |
 Núcleo      Pagamento      Preparo
(Pedido +    (BD próprio)  (BD próprio)
 Cardápio)
(BD próprio)
        \         |          /
         Message Broker (RabbitMQ)
                  |
        Read model (CQRS) + Notificação

Transversal: logs JSON com correlation-id · OpenTelemetry · CI/CD
```

### 5.2 Stack padrão (alterável por ADR)

A escolha de linguagem é livre. **Padrão sugerido** (leve para máquinas de 8 GB): TypeScript com Node 22 e NestJS ou Fastify, PostgreSQL 16 (uma instância/container por serviço), RabbitMQ 3, Redis (read model, opcional), Docker e Docker Compose, GitHub Actions, SonarCloud, OpenTelemetry + Jaeger (rastreio), Vitest/Jest + Testcontainers. Alternativa válida: Java 21 + Spring Boot (alinhado ao livro de Richardson), mas consome mais memória.

### 5.3 API Gateway / BFF

Um componente simples (Fastify/NestJS ou Nginx + BFF) que valida JWT, roteia, propaga `X-Correlation-Id`, aplica timeout e entrega ao front **um endpoint por tela**. O BFF deve **degradar** quando um serviço cai (ex.: mostrar pedidos sem status de pagamento, com aviso, em vez de erro 500).

### 5.4 Fluxo da SAGA (orquestrada, recomendada)

O ADR do Encontro 5 deve comparar **coreografada × orquestrada**. Recomendação inicial: **orquestrada**, com o orquestrador dentro do serviço Núcleo (contexto Pedido), porque o fluxo fica explícito e testável.

| Passo | Ação | Serviço | Compensação |
| --- | --- | --- | --- |
| 1 | Criar pedido `PENDENTE` | Núcleo | Marcar `CANCELADO` |
| 2 | Reservar porção no turno | Preparo | Liberar reserva |
| 3 | Cobrar pedido | Pagamento | Estornar |
| 4 | Confirmar pedido e gerar código de retirada | Núcleo | — (passo final) |
| 5 | Enviar à fila da cozinha | Preparo | Estornar + liberar reserva |

**Cenários de falha obrigatórios (cada um com teste automatizado):**

1. Sem vagas no turno → pedido `FALHOU`, nada cobrado.
2. Pagamento recusado → libera reserva → pedido `CANCELADO`.
3. Pagamento com timeout → retry com idempotência; esgotadas as tentativas, compensa.
4. Cozinha cancela turno após pagamento → estorno e cancelamento.
5. Serviço Pagamento fora do ar durante a saga → circuit breaker abre, saga fica `AGUARDANDO`/compensa por timeout, sistema não trava.
6. Mensagem duplicada entregue duas vezes → efeito aplicado **uma única vez**.

### 5.5 Eventos (contrato mínimo)

Todos os eventos têm envelope: `eventId` (UUID), `eventType`, `occurredAt`, `correlationId`, `aggregateId`, `version`, `payload`.

| Evento | Produtor | Consumidores |
| --- | --- | --- |
| `PedidoCriado` | Núcleo | Read model, Notificação |
| `PorcaoReservada` / `ReservaFalhou` | Preparo | Núcleo (saga), Read model |
| `PagamentoAprovado` / `PagamentoRecusado` | Pagamento | Núcleo (saga), Read model |
| `PagamentoEstornado` | Pagamento | Núcleo (saga), Read model |
| `PedidoConfirmado` / `PedidoCancelado` | Núcleo | Preparo, Read model, Notificação |
| `PreparoIniciado` / `PedidoPronto` / `PedidoRetirado` | Preparo | Núcleo, Read model, Notificação |
| `ReservaLiberada` | Preparo | Núcleo, Read model |

Comandos da saga trafegam em filas dedicadas (`pagamento.comandos`, `preparo.comandos`); eventos em um exchange `topic`. Cada consumidor tem fila própria e **dead-letter queue**.

---

## 6. Padrões obrigatórios (mapa do semestre)

| Padrão | Onde aplicar neste projeto | Encontro |
| --- | --- | --- |
| Bounded Context | Pedido, Cardápio, Pagamento, Preparo separados por módulos com API pública e sem acesso cruzado a tabelas | E2 |
| Database per Service | Um banco por serviço; migrations por serviço | E3 |
| API Gateway / BFF | Entrada única, agregação de telas | E3 |
| Outbox | Núcleo, Pagamento e Preparo gravam evento na tabela `outbox` na **mesma transação** do dado; um relay publica no broker | E4 |
| Idempotência | Tabela `processed_messages` (eventId + consumidor) com restrição única; cobrança idempotente | E4 |
| SAGA | Fluxo da Seção 5.4 | E5 |
| CQRS | Read model "Meus pedidos" / "Painel do turno" | E6 |
| Event Sourcing | Aplicado ao ledger do Pagamento (ver 7.4) | E6 |
| Circuit Breaker, Retry, Timeout | Chamadas síncronas BFF→serviços e Núcleo→Pagamento | E7 |

---

## 7. Requisitos de dados e consistência

### 7.1 Núcleo (Pedido + Cardápio)

Tabelas mínimas: `pratos`, `cardapios`, `cardapio_itens`, `precos`, `pedidos` (id, comensal\_id, categoria, data, refeicao, turno\_id, prato\_id, valor, estado, motivo, codigo\_retirada, versao), `saga_pedido` (pedido\_id, passo\_atual, estado, tentativas, atualizado\_em), `outbox`, `processed_messages`.

### 7.2 Pagamento

Tabelas mínimas: `carteiras` (comensal\_id, saldo calculado ou derivado), `pagamentos` (id, pedido\_id, tentativa\_id, valor, estado, chave\_idempotencia **única**), `ledger` (append-only), `outbox`, `processed_messages`.

### 7.3 Preparo

Tabelas mínimas: `turnos` (data, refeicao, inicio, fim, capacidade), `reservas` (id, pedido\_id **única**, turno\_id, estado, expira\_em), `tickets` (pedido\_id, estado, codigo), `outbox`, `processed_messages`. Reserva deve usar controle de concorrência (lock otimista ou `UPDATE ... WHERE reservadas < capacidade`) para **nunca estourar a capacidade** sob requisições simultâneas — com teste de concorrência.

### 7.4 Event Sourcing (escopo limitado e deliberado)

Aplicar Event Sourcing **apenas ao agregado Carteira/Ledger do Pagamento**: o saldo é o resultado da soma de eventos (`CreditoRecarregado`, `DebitoEfetuado`, `EstornoEfetuado`), com snapshot opcional. O mesmo mecanismo de **replay** reconstrói o read model CQRS. Registrar em ADR por que Event Sourcing só aqui (auditabilidade financeira) e não no sistema inteiro.

### 7.5 Consistência

Consistência **eventual** entre serviços, documentada por ADR. Nunca usar transação distribuída (2PC). Toda publicação de evento passa pelo Outbox; nunca publicar direto no broker dentro do caso de uso.

---

## 8. Requisitos não funcionais

| ID | Requisito | Critério de aceite |
| --- | --- | --- |
| RNF-01 | Subir tudo com um comando | `docker compose up --build` sobe 3 serviços, 3 bancos, broker, gateway e observabilidade, em máquina com 8 GB de RAM |
| RNF-02 | Reprodutibilidade | README permite subir do zero e rodar o fluxo feliz em menos de 15 min |
| RNF-03 | Resiliência | Derrubar Pagamento ou Preparo não derruba o sistema; o BFF responde degradado |
| RNF-04 | Observabilidade | Correlation-id em **todo** log, requisição e evento; traces ponta a ponta no Jaeger |
| RNF-05 | Logs | JSON estruturado com `service`, `level`, `correlationId`, `orderId` |
| RNF-06 | Segurança | JWT validado no gateway, segredos fora do Git, validação de entrada, ausência de dados sensíveis em logs; checar OWASP API Top 10 básico |
| RNF-07 | Desempenho | Criar pedido responde (aceite) em menos de 500 ms p95 em ambiente local; processamento da saga é assíncrono |
| RNF-08 | Qualidade | Cobertura mínima de 70% em regras de domínio; SonarCloud sem *blocker/critical* |
| RNF-09 | Custo | Tudo gratuito, sem cartão de crédito |
| RNF-10 | Portabilidade | Configuração por variáveis de ambiente; `.env.example` completo |

**Resiliência (detalhe):** timeouts explícitos em toda chamada síncrona (ex.: 2 s); retry com backoff exponencial e jitter apenas em operações idempotentes; circuit breaker nas chamadas BFF→serviços e Núcleo→Pagamento (estados fechado, aberto, meio-aberto, métricas expostas); health checks `/health/live` e `/health/ready` por serviço; consumidores com DLQ e reprocessamento manual.

---

## 9. Contratos de API (rascunho)

Contratos em **OpenAPI 3** versionados em `contracts/`, um arquivo por serviço, com testes de contrato. Endpoints mínimos:

**Núcleo (via gateway)**

- `GET /cardapio?data=&refeicao=`
- `POST /pedidos` (cabeçalho `Idempotency-Key`) → `202 Accepted` com `pedidoId`
- `GET /pedidos/{id}`
- `POST /pedidos/{id}/cancelar`
- `POST /admin/pratos`, `POST /admin/cardapios`, `PUT /admin/precos`

**Pagamento**

- `POST /carteiras/{comensalId}/recargas`
- `GET /carteiras/{comensalId}/saldo`
- `POST /admin/gateway/falha` (injeção de falha: `{modo: "recusar"|"timeout"|"lento"|"normal"}`)

**Preparo**

- `POST /admin/turnos`
- `GET /turnos?data=&refeicao=` (vagas disponíveis)
- `GET /cozinha/fila?turnoId=`
- `POST /cozinha/pedidos/{id}/iniciar`, `/pronto`
- `POST /balcao/retirada` (valida código)

**BFF / Read model**

- `GET /bff/meus-pedidos`
- `GET /bff/painel-turno/{turnoId}`

Erros no padrão RFC 7807 (`application/problem+json`).

---

## 10. Estratégia de testes

1. **Unitários** das regras de domínio (preço por categoria, transições de estado do pedido, capacidade do turno, saldo da carteira).
2. **Integração** com **Testcontainers** (PostgreSQL e RabbitMQ reais) para Outbox, consumidor idempotente e reserva concorrente.
3. **Contrato**: provedor e consumidor contra o OpenAPI.
4. **SAGA**: um teste por cenário de falha da Seção 5.4, **forçando** a falha (exigência do Desafio 5).
5. **Idempotência**: publicar a mesma mensagem 3 vezes e verificar efeito único.
6. **Concorrência**: 200 requisições simultâneas para 150 vagas; no máximo 150 reservas.
7. **Resiliência**: derrubar o container Pagamento e verificar degradação e abertura do circuit breaker.
8. **Replay**: apagar o read model, reprocessar eventos e comparar com o estado anterior.
9. **Ponta a ponta** (fluxo feliz) rodando na CI com Compose.

---

## 11. Plano de entregas por desafio

Prazo de cada desafio: **véspera do encontro seguinte, 23h59**. PR aberto, com descrição, e link no campus virtual. A menor nota entre os 8 desafios é descartada, mas cada desafio depende do anterior funcionando.

### D1 — Fundação (prazo: véspera do E2)

- Repositório `gcc267-2026-2/<equipe>-restaurante-universitario` com README e licença.
- `docs/equipe.md`, `docs/visao-produto.md` (usar a Seção 1 como base, incluindo a transação que atravessa contextos).
- `docs/adr/0000-registro-de-decisoes.md`.
- CI (GitHub Actions) verde com build e lint.
- Estrutura de pastas, `.gitignore`, `.env.example`, template de PR.
- **Aceite:** PR aberto, CI verde, ADR-000 presente.

### D2 — Monólito modular (véspera do E3)

- Realizar Event Storming e registrar em `docs/dominio/` (eventos, comandos, agregados, contextos) e diagramas C4 níveis 1 e 2 (Mermaid).
- Monólito com **módulos** Pedido, Cardápio, Pagamento e Preparo, cada um com API pública interna e **sem acesso cruzado a tabelas** (verificar com teste de arquitetura, ex.: ArchUnit ou dependency-cruiser).
- Um fluxo ponta a ponta: criar pedido → reservar → pagar → confirmar (síncrono, dentro do monólito, ainda sem broker).
- ADR-001 (estilo arquitetural), ADR-002 (stack).
- **Aceite:** fluxo feliz por teste automatizado; Compose sobe o monólito + banco.

### D3 — Serviços e contratos (véspera do E4)

- Contratos OpenAPI dos serviços **Pagamento** e **Preparo**.
- Docker Compose com 3 serviços, 3 bancos, gateway/BFF.
- Database per Service com migrations por serviço.
- ADR-003 (decomposição e fronteiras), ADR-004 (Gateway vs BFF).
- **Aceite:** `docker compose up` sobe tudo; chamadas passam pelo gateway; testes de contrato passando.

### D4 — Mensageria (véspera do E5)

- RabbitMQ no Compose; exchange/filas/DLQ declaradas em código.
- **Outbox** transacional e relay em pelo menos um serviço (idealmente os três).
- Consumidor **idempotente** (`processed_messages`).
- Um evento real ponta a ponta (ex.: `PagamentoAprovado` → Núcleo).
- ADR-005 (broker e garantia de entrega *at-least-once*).
- **Aceite:** teste que derruba o broker durante a gravação e prova que nenhum evento se perde; teste de mensagem duplicada.

### D5 — SAGA (véspera do E6)

- SAGA completa de pedido (Seção 5.4) com compensações.
- Tabela `saga_pedido` com estado persistido e recuperação após reinício do orquestrador.
- Testes que **forçam** cada falha da lista.
- ADR-006 (coreografada × orquestrada, com a justificativa defendida).
- **Aceite:** todos os 6 cenários de falha passam automaticamente.

### D6 — CQRS e Event Sourcing (véspera do E7)

- Read model alimentado exclusivamente por eventos; endpoints `bff/meus-pedidos` e `bff/painel-turno`.
- Ledger event-sourced no Pagamento; projeção do saldo; replay.
- ADR-007 (CQRS) e ADR-008 (escopo do Event Sourcing).
- **Aceite:** teste de replay reconstruindo o read model; consulta única devolve dados dos três contextos.

### D7 — Resiliência e observabilidade (véspera do E8)

- Circuit breaker, retry com backoff, timeouts; health checks.
- OpenTelemetry com traces ponta a ponta (gateway → núcleo → broker → consumidores) e Jaeger no Compose; correlation-id em todos os logs.
- BFF degradando de forma elegante.
- ADR-009 (política de resiliência).
- **Aceite:** derrubar Pagamento mantém o sistema respondendo; trace único cobre uma saga completa.

### D8 — Entrega e operação (véspera do E9)

- Pipeline CI/CD completo (build, testes, Sonar, imagem Docker, deploy em camada gratuita ou ambiente reprodutível).
- Segredos fora do Git (GitHub Secrets, `.env`); varredura de segredos na CI (gitleaks).
- README reprodutível e **roteiro do teste do caos** (`docs/caos/roteiro.md`).
- Feature flag simples (ex.: ativar/desativar o gateway fake de falhas).
- **Aceite:** alguém externo sobe o sistema só com o README; roteiro do caos executável.

### E9 — Apresentação final

Demo com falha injetada ao vivo: o professor derruba um serviço no meio da demonstração. Preparar roteiro de 2 cenários (derrubar Pagamento no meio de uma saga; derrubar Preparo com pedidos pendentes) e demonstrar compensação e degradação.

---

## 12. Checklist arquitetural (rubrica do professor)

Marcar cada item com o PR e o teste que o comprova.

| Item | Onde está neste projeto | Evidência |
| --- | --- | --- |
| ≥3 contextos delimitados | Pedido, Cardápio, Pagamento, Preparo | Event Storming + testes de arquitetura |
| ≥2 serviços implantáveis sozinhos | Pagamento e Preparo (+ Núcleo) | Compose + Dockerfiles |
| Database per Service | 3 bancos independentes | Migrations por serviço |
| Message broker no ar | RabbitMQ | Compose |
| API Gateway ou BFF | Gateway/BFF | Código e ADR-004 |
| 1 SAGA completa com compensação | Saga de pedido | 6 testes de falha |
| 1 read model CQRS | Meus pedidos / Painel do turno | Teste de replay |
| Outbox transacional | Os três serviços | Teste de broker fora do ar |
| Consumidor idempotente | Todos os consumidores | Teste de duplicidade |
| Timeout, retry e circuit breaker | BFF e chamadas ao Pagamento | Teste de resiliência |
| Pipeline de CI verde | GitHub Actions | Badge no README |
| ADRs versionados | `docs/adr/` (ADR-000 a 009+) | Pasta |
| Correlation-id em todo log | Middleware + OpenTelemetry | Trace/log amostra |
| README que sobe do zero | README | Teste por outra pessoa |

---

## 13. Estrutura sugerida do repositório

```
.
├── README.md
├── docker-compose.yml
├── .env.example
├── .github/
│   ├── workflows/ci.yml
│   └── pull_request_template.md
├── contracts/            # OpenAPI por serviço
├── docs/
│   ├── adr/              # 0000-... em diante
│   ├── dominio/          # Event Storming, C4
│   ├── explicacoes/      # um resumo por desafio
│   ├── caos/roteiro.md
│   ├── equipe.md
│   └── visao-produto.md
├── services/
│   ├── nucleo/           # Pedido + Cardápio + orquestrador
│   ├── pagamento/
│   └── preparo/
├── gateway/              # API Gateway / BFF
├── readmodel/            # projeções CQRS (pode viver no BFF)
└── scripts/              # seed, utilitários, caos
```

---

## 14. Definição de pronto (DoD) por PR

- [ ] Descrição do PR preenchida (o quê, por quê, como testar, padrão aplicado).
- [ ] CI verde, sem segredos, sem cobertura reduzida.
- [ ] Testes que **provam** o padrão (não só o caminho feliz).
- [ ] ADR criado ou atualizado quando houve decisão arquitetural.
- [ ] README e `.env.example` atualizados.
- [ ] `docs/explicacoes/dN-*.md` escrito.
- [ ] Pelo menos uma revisão de código de outro integrante, com comentário técnico.
- [ ] Logs com correlation-id nos novos fluxos.

---

## 15. Fora de escopo

Pagamento real com cartão ou PIX, aplicativo móvel nativo, integração com sistemas institucionais da UFLA (SIG), controle de estoque de insumos, planejamento nutricional e multi-campus. Interface web é opcional e deve ser mínima.

---

## 16. Riscos e mitigações

| Risco | Mitigação |
| --- | --- |
| Fatiar serviços cedo demais (monólito distribuído) | Cumprir D2 antes de qualquer extração; teste de arquitetura |
| Código que ninguém da equipe entende | Arquivos de explicação por desafio, ensaio da vitrine com sorteio interno |
| Máquina com pouca RAM | Imagens leves (Alpine), um Postgres por serviço com limites de memória, Jaeger *all-in-one* |
| Saga "funciona só no caminho feliz" | Testes forçando cada falha desde o D5 |
| Atraso acumulado | Cada desafio depende do anterior; trabalhar cerca de 4 h por semana |
| Eventos perdidos ou duplicados | Outbox + idempotência + DLQ desde o D4 |

---

## 17. Prompt de partida sugerido para o agente

> Leia este documento inteiro. Você vai construir o projeto **RU Digital** desafio por desafio, começando por **D1**. Antes de escrever código, liste as tarefas do desafio, os arquivos que serão criados e os testes de aceite. Depois implemente, rode os testes e a CI localmente, e abra um PR com a descrição completa. Não avance para o desafio seguinte sem o anterior verde e documentado. Se precisar tomar uma decisão arquitetural, escreva o ADR com opções, decisão e consequências. Nunca versione segredos. Explique suas escolhas em linguagem simples nos arquivos `docs/explicacoes/`.
