# RU Digital — Restaurante Universitário

Projeto da disciplina **GCC267 — Projeto Integrador I** (DCC/UFLA, 2026/2, Turma 14A).
Domínio: **D6 — Restaurante Universitário**.

## O que é

Plataforma web que integra as três frentes da operação de um restaurante universitário:

- **Pedido** — cardápio fixo diário publicado no sistema, gestão de refeições (cadastro, edição, remoção e disponibilidade) e montagem da comanda.
- **Pagamento** — carteira digital por usuário, com histórico de recargas, débitos de pedidos, estornos automáticos por compensação e simulação de indisponibilidade para testes.
- **Preparo** — fila de produção da cozinha com tela dedicada de detalhes do pedido e progressão controlada de status (`recebido` → `em_preparo` → `pronto` → `retirado`).

Veja também a visão original do produto em [`docs/visao-produto.md`](docs/visao-produto.md).

## Estado atual do sistema

O sistema encontra-se funcional de ponta a ponta como um monólito modular em **TypeScript (Node.js + Express + React/Vite/Tailwind CSS)** com **bancos de dados isolados por contexto delimitado (*Database per Service*)**:

- **Autenticação e controle de acesso por perfil (RBAC no servidor)**:
  - Sessões autenticadas via token `Authorization: Bearer` assinado (`HMAC-SHA256`) e senhas com hash `scrypt` + salt por usuário.
  - Três ambientes separados por login (cada conta acessa exclusivamente as rotas e telas do seu perfil):
    - **Aluno** (`aluno`): consulta do cardápio, montagem da comanda, envio de pedidos via SAGA, acompanhamento em tempo real dos próprios pedidos e carteira digital com recarga e extrato.
    - **Cozinha** (`cozinha`): fila de pedidos pagos, tela dedicada de detalhes de cada pedido e avanço controlado de status de preparo, além de visualização do cardápio do turno.
    - **Gestão** (`gestao`): cadastro, edição, remoção e controle de disponibilidade dos itens do cardápio diário, visualização das comandas, auditoria das execuções da SAGA e chave para simular indisponibilidade do serviço de Pagamento.
  - Suporte a **Primeiro acesso** (definição de senha inicial na primeira entrada), autocadastro de novas contas de aluno e configuração opcional de senhas de ambiente (`COZINHA_PASSCODE` e `GESTOR_PASSCODE`).
- **Orquestração SAGA (*Fazer Pedido*) com compensação e `correlationId`**:
  1. **Pedido**: valida itens, quantidades e disponibilidade e registra a comanda como `PENDENTE`.
  2. **Pagamento**: realiza o débito atômico na carteira do usuário. Se houver saldo insuficiente (`HTTP 422`) ou indisponibilidade do serviço (`HTTP 503`), a SAGA compensa automaticamente cancelando a comanda (`CANCELADO_COMPENSADO`) sem enviar o pedido para a cozinha.
  3. **Preparo**: enfileira o pedido na cozinha e confirma a comanda (`CONFIRMADO`). Caso a etapa de preparo falhe após o débito, a SAGA executa compensação dupla: estorna o valor na carteira (`ESTORNO_COMPENSACAO`) e cancela a comanda.
- **Tratamento de erros e integridade de estado**:
  - As rotas retornam códigos HTTP semânticos (`400`, `401`, `403`, `404`, `409`, `422`, `503`) com mensagens claras e detalhamento no frontend.
  - Operações com falha não alteram indevidamente saldos, cardápio, fila de preparo ou rascunho da comanda do aluno (incluindo preservação do carrinho e da mensagem de erro em caso de saldo insuficiente).
- **Persistência dupla (PostgreSQL + fallback em memória)**:
  - Quando configurado (padrão no Docker Compose), cada contexto utiliza sua própria instância PostgreSQL (`Database per Service`), com criação automática de tabelas e carga inicial idempotente na subida do servidor.
  - Quando executado localmente sem variáveis de banco de dados, opera com armazenamento isolado em memória RAM por contexto.

## Contextos, serviços e bancos

| Serviço / Contexto | Responsabilidade | Banco PostgreSQL |
|---|---|---|
| `pedido` | Cardápio do dia, comandas, orquestração SAGA (`saga.*`) e contas/sessões (`auth.*`) | `postgres-pedido` (`pedido_db`) |
| `pagamento` | Carteira digital, extrato, débito/estorno atômico e simulação de falha | `postgres-pagamento` (`pagamento_db`) |
| `preparo` | Fila de produção, detalhes e transições de status na cozinha | `postgres-preparo` (`preparo_db`) |

## Como rodar

### Opção 1: Sistema completo com Docker Compose (recomendado)

```bash
docker compose up
```

Todos os serviços já possuem valores padrão configurados no `docker-compose.yml` para subir o servidor web e os três bancos PostgreSQL sem configuração manual prévia:

- **Aplicação Web (`web`)**: `http://localhost:3000`
- **Healthcheck da API**: `http://localhost:3000/api/health`
- **PostgreSQL `pedido`** (`pedido_db`, usuário `ru_pedido`): porta `5433`
- **PostgreSQL `pagamento`** (`pagamento_db`, usuário `ru_pagamento`): porta `5434`
- **PostgreSQL `preparo`** (`preparo_db`, usuário `ru_preparo`): porta `5435`

Na primeira execução, o servidor cria automaticamente os schemas/tabelas e insere o cardápio, contas iniciais, carteiras, pedidos e execuções SAGA de exemplo.

### Opção 2: Execução local com Node.js (sem Docker)

Requer **Node.js 22+**:

```bash
npm install
npm run dev
```

Acesse `http://localhost:3000`. Sem variáveis de banco configuradas, o servidor inicia em modo em memória; caso queira conectar a instâncias PostgreSQL locais, copie `.env.example` para `.env` e preencha as credenciais/URLs desejadas.

### Variáveis de ambiente e acesso inicial

- `PORT` (padrão `3000`) e `NODE_ENV` (padrão `development` localmente / `production` no Docker).
- `COZINHA_PASSCODE` e `GESTOR_PASSCODE` (opcionais): quando vazias, as contas operacionais (`cozinha@ru.ufla.br` e `gestor@ru.ufla.br`) permitem definir a senha diretamente na tela de login via **Primeiro acesso**; quando preenchidas, passam a exigir a senha configurada no ambiente.
- `DATABASE_URL_PEDIDO`, `DATABASE_URL_PAGAMENTO`, `DATABASE_URL_PREPARO` (ou variáveis individuais `*_DB_HOST`, `*_DB_PORT`, `*_DB_NAME`, `*_DB_USER`, `*_DB_PASSWORD`).
- `SESSION_SECRET` (opcional): chave para assinatura dos tokens de sessão; se omitida, é gerada automaticamente em memória na inicialização.

### Scripts úteis

- `npm run dev` — inicia o servidor Express com Vite em modo desenvolvimento.
- `npm run lint` — executa verificação de tipos TypeScript (`tsc --noEmit`).
- `npm run build` — gera o build de produção do frontend em `dist/`.
- `npm start` — inicia o servidor em modo produção servindo `dist/`.

## Estrutura do projeto

- `server.ts` — entrada da API REST, autenticação, autorização por perfil e servidor web.
- `src/server/contexts/` — contextos delimitados `pedido`, `pagamento` e `preparo`.
- `src/server/saga/fazerPedidoSaga.ts` — orquestrador SAGA com compensação.
- `src/server/auth/authContext.ts` — gestão de contas, hashes `scrypt` e sessões `HMAC-SHA256`.
- `src/server/db/` — carregamento de padrões de ambiente e pools isolados do PostgreSQL.
- `src/components/` — interfaces separadas por perfil (`LoginView`, `CardapioPedidoView`, `CarteiraView`, `PreparoView`, `PedidoCozinhaDetalhesView`, `GestaoSagaView`, `SagaTracePanel`, `FeedbackBanner`).
- `docker-compose.yml` e `Dockerfile` — orquestração dos 3 bancos PostgreSQL e do servidor web.

## Documentação

- [`docs/visao-produto.md`](docs/visao-produto.md) — problema, público-alvo e transação distribuída
- [`docs/equipe.md`](docs/equipe.md) — integrantes e organização do time
- [`docs/adr/`](docs/adr/) — registro das decisões arquiteturais (ADRs)

## Equipe

**Equipe ratatouile** — veja [`docs/equipe.md`](docs/equipe.md).

## Disciplina

- **Professor:** Dr. Rafael S. Durelli
