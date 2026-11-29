# ADR-017 — Contratos mínimos da spec reduzida via aliases

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

A especificação reduzida (`docs/escopo-reduzido-oficial.md`) define os caminhos mínimos
`POST /pedidos` → 202 com `pedidoId`, `GET /bff/meus-pedidos`, `GET /cozinha/fila` e
`POST /admin/gateway/falha` (`normal|recusar|timeout`), com `comensalId` no cabeçalho e sem
autenticação. O sistema entregue usa `/api/saga/fazer-pedido` (201), `/api/bff/…`,
`/api/preparo/fila`, flag booleana de falha e JWT/RBAC — todas com suítes verdes.

## Opções consideradas

1. Adicionar aliases para os caminhos da nova spec, mantendo as rotas atuais.
2. Substituir as rotas atuais pelas novas (quebra testes, README e contratos existentes).
3. Criar um gateway separado só para traduzir os caminhos — infraestrutura extra fora do mínimo.

## Decisão

Adotar a opção 1. A rota `/pedidos` retorna `202 { pedidoId }` e usa `comensalId` do cabeçalho
quando presente; sem cabeçalho, mantém-se o comportamento legado para não quebrar as suítes.
`/admin/gateway/falha` aceita `normal`, `recusar` e `timeout` e substitui a flag booleana como
interface administrativa (o comportamento antigo permanece como alias). Os contratos OpenAPI
existentes ganham os novos paths.

## Consequências

- Nenhuma suíte existente é reescrita; o checklist passa a ser verificável pelos caminhos da spec.
- Duas interfaces para o mesmo comportamento precisam ser documentadas no README como
  "nova (spec) x legada (compatibilidade)".
- A autenticação continua fora do escopo novo: o cabeçalho `comensalId` é suficiente para os
  aliases; o JWT antigo fica apenas nas rotas legadas.

## Registro de implementação (BR-10)

- Aliases montados em `src/server/routes/specMinima.ts` e registrados no perfil núcleo;
  `/admin/gateway/falha` também é montado no perfil pagamento, onde a configuração é persistida.
- `POST /pedidos` usa o prato de seed `ref-01` e o preço por categoria do cardápio; responde
  `202 { pedidoId }` tanto no caminho feliz quanto na compensação, cujo desfecho é lido em
  `/bff/meus-pedidos`.
- Os modos são persistidos em `gateway_falha_config`. `timeout` reutiliza a flag booleana de
  indisponibilidade (retry/circuit breaker/BFF degradado); `recusar` devolve recusa sem débito
  e a SAGA existente compensa (reserva liberada + comanda cancelada), sem estorno.
- Nenhuma rota legada, regra de SAGA, autenticação ou dependência foi alterada.
