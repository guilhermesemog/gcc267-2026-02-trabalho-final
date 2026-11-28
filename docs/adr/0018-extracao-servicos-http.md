# ADR-018 — Extração de Pagamento e Preparo com chamadas HTTP

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

A spec reduzida exige Pagamento e Preparo extraídos como serviços, cada um com banco próprio, e
comunicação entre serviços apenas por eventos/comandos no broker e chamadas via API. Hoje os três
perfis (`SERVICE_ROLE`) carregam todos os contextos no mesmo processo (ADR-014), e a SAGA chama
`pagamentoContext` e `preparoContext` por funções em processo.

## Opções consideradas

1. Extrair os dois serviços com clientes HTTP no Núcleo/BFF, mantendo fallback em processo quando
   a URL do serviço não está configurada (desenvolvimento/testes).
2. Manter os perfis atuais e documentar a divergência.
3. Extrair somente o Pagamento.

## Decisão

Adotar a opção 1:

- `services/pagamento.ts` e `services/preparo.ts` passam a ser os processos donos das operações
  dos respectivos contextos, com rotas HTTP próprias e banco exclusivo.
- O Núcleo usa clientes HTTP para cobrar/estornar e reservar/liberar quando `PAGAMENTO_URL` /
  `PREPARO_URL` estão definidos. Sem essas variáveis, usa as funções locais — assim as suítes
  atuais continuam verdes e a subida local continua simples.
- As chaves de idempotência (`paymentAttemptId`, `pedidoId`) e os eventos publicados via outbox
  permanecem os mesmos; a SAGA continua orquestrada no Núcleo (ADR-005).
- O Compose define as URLs dos serviços no perfil `núcleo`; o BFF também consulta Pagamento/Preparo
  por HTTP quando as URLs existem.

## Consequências

- A extração é real no Compose e progressiva em desenvolvimento; o fallback é uma ponte
  transitória, documentada como tal.
- A latência e falhas de rede passam a fazer parte da SAGA — cobertas por timeout/retry e circuit
  breaker (ADR-019).
- Nenhum dado é compartilhado entre bancos; os eventos continuam sendo a única integração
  assíncrona.

## Registro de implementação (BR-11 — 28/11/2026)

Implementado somente o Pagamento (o Preparo fica para task posterior):

- `src/server/clients/pagamento.ts`: cliente HTTP com `PAGAMENTO_URL`, `PAGAMENTO_TIMEOUT_MS`,
  `paymentAttemptId` inalterado e `X-Correlation-Id` propagado; sem a URL chama o contexto local.
- `src/server/routes/pagamento.ts`: API interna `POST /internal/pagamento/cobrar`,
  `POST /internal/pagamento/estornar` e `GET /internal/pagamento/perfil/:usuarioId`, descrita em
  `contracts/pagamento.json`. Nenhuma regra de domínio foi reescrita: as rotas delegam ao
  `pagamentoContext`.
- `src/server/saga/fazerPedidoSaga.ts` e `src/server/routes/specMinima.ts`: perfil, cobrança e
  estorno da SAGA passam pelo cliente quando a URL existe; compensações e eventos via outbox
  permanecem os mesmos.
- `docker-compose.yml`: `web-nucleo` aponta para `http://web-pagamento:3000` e espera o
  healthcheck do serviço; `web-pagamento` não recebe a URL (evita chamada a si mesmo).
- Limitação transitória registrada: os processos ainda carregam todos os contextos (ADR-014) e
  as consultas de saúde/BFF usam a flag local, que no Compose lê o mesmo banco do Pagamento.

## Registro de implementação (BR-12 — 28/11/2026)

Implementado o Preparo como serviço HTTP, completando a opção 1 para os dois serviços:

- `src/server/clients/preparo.ts`: cliente HTTP com `PREPARO_URL` / `PREPARO_TIMEOUT_MS`. Reserva
  (`pedidoId` como chave idempotente), liberação, confirmação, consulta de reserva, enfileiramento e
  fila usam a API do serviço; sem a URL, as funções locais continuam valendo. `X-Correlation-Id`
  é propagado em todas as chamadas.
- `src/server/routes/preparo.ts`: API interna `POST /internal/preparo/reservar`,
  `POST /internal/preparo/liberar`, `POST /internal/preparo/confirmar`,
  `GET /internal/preparo/reserva/:pedidoId`, `POST /internal/preparo/enfileirar` e
  `GET /internal/preparo/fila`, descritas em `contracts/preparo.json`. As rotas delegam ao
  `preparoContext`: capacidade, expiração e idempotência não foram reescritas.
- `src/server/saga/fazerPedidoSaga.ts` e `src/server/routes/specMinima.ts`: passos do Preparo e o
  alias `/cozinha/fila` usam o cliente quando a URL existe. `liberar` tem circuito próprio para
  que a compensação não seja bloqueada pela reserva; a fila também tem circuito separado.
  Eventos via outbox, checkpoints e a orquestração da SAGA permanecem no Núcleo.
- `docker-compose.yml`: `web-nucleo` aponta para `http://web-preparo:3000`, espera o healthcheck
  do serviço e não repassa a URL a `web-preparo` (evita chamada a si mesmo). `.env.example` documenta
  as duas variáveis; `README.md` registra o modo HTTP.
- ADR-019: `opossum` também protege as chamadas ao Preparo, com timeout explícito e retry somente
  nas operações idempotentes (reserva/liberação/confirmação); enfileirar não tem retry para não
  duplicar a entrada da fila.
- Limitação transitória mantida: os processos seguem carregando todos os contextos (ADR-014), e
  consultas fora da SAGA (painel de turno e cancelamento pelo comensal) ainda usam o contexto local,
  que no Compose lê o mesmo banco do Preparo. A extração é progressiva, não um isolamento total.
