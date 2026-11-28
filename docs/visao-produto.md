# Visão de Produto — Restaurante Universitário (D6)

> Alinhada à **Seção 1** de `docs/escopo-reduzido-oficial.md`, a fonte de verdade desde 28/11/2026.
> O que não está no escopo reduzido não é prometido aqui.

## Problema

Filas e falta de previsibilidade no Restaurante Universitário. Hoje o cardápio e as vagas por turno não
são consultáveis de forma confiável antes do pedido, a cobrança acontece separadamente do pedido e a
cozinha não enxerga a fila de preparo de forma estruturada. O resultado é espera, cobrança sem
relação com a refeição e pouca rastreabilidade entre o que foi pedido, pago e preparado.

## Público-alvo

- **Alunos (comensais):** consultam o cardápio do dia e os turnos com vagas, pedem uma refeição e
  acompanham o status do próprio pedido.
- **Cozinha:** enxerga a fila de pedidos confirmados e trabalha com a capacidade do turno já reservada.

Não há autenticação neste escopo: o pedido é identificado por um `comensalId` enviado no cabeçalho.

## Proposta de valor

Uma transação única e previsível: o aluno pede uma refeição a partir de dados de seed, uma porção é
reservada no turno, o pagamento é cobrado em um gateway simulado e o pedido é confirmado. Se a
cobrança falha, a reserva é liberada e o pedido é cancelado — sem débito e sem comanda "pendurada".
A cozinha acompanha apenas a fila de pedidos confirmados.

## Contextos delimitados (Bounded Contexts)

| Contexto | Responsabilidade |
|---|---|
| **Pedido** | Criar o pedido, orquestrar a SAGA e manter o estado do pedido (`PENDENTE`, `CONFIRMADO`, `CANCELADO`); cardápio fixo de seed |
| **Pagamento** | Cobrar o valor fixo e estornar; gateway simulado com falha configurável (`normal`, `recusar`, `timeout`) |
| **Preparo** | Capacidade fixa do turno de seed, reservar e liberar porção, fila da cozinha |

Cada contexto é dono do próprio banco (Database per Service) e não acessa tabelas dos outros. A
entrada única é um Gateway/BFF, que roteia, propaga `X-Correlation-Id` e agrega a consulta de pedidos.

## A transação que atravessa contextos (SAGA)

### Fluxo: fazer pedido

1. **Pedido** — cria o pedido como `PENDENTE`.
2. **Preparo** — reserva uma porção no turno escolhido (compensação: liberar a reserva).
3. **Pagamento** — cobra o valor fixo no gateway simulado (compensação: estornar).
4. **Pedido** — confirma o pedido; a cozinha o vê na fila.

**Por que compensar:** os serviços têm bancos separados, então não existe `ROLLBACK` que desfaça um
passo já executado em outro contexto. Sem vagas no turno, o pedido é cancelado e nada é cobrado; se o
pagamento for recusado, a reserva é liberada e o pedido é cancelado. A SAGA é orquestrada no Pedido e
seu estado fica persistido em `saga_pedido`.

## Escopo explícito (mínimo)

- Cardápio do dia e turnos com vagas a partir de dados de seed, sem tela de cadastro.
- `POST /pedidos` (202 com `pedidoId`), `GET /bff/meus-pedidos` e `GET /cozinha/fila`.
- Falha do gateway injetável por variável de ambiente ou `POST /admin/gateway/falha`.
- Três cenários de falha com teste automatizado: sem vagas, pagamento recusado e mensagem duplicada
  com efeito único.

## Fora de escopo

Carteira e recarga, preços por categoria, QR code, cancelamento pelo usuário, notificação,
almoço/jantar separados, cadastro pelo operador, front-end elaborado, autenticação, Event Sourcing,
teste de carga/concorrência, metas de desempenho, cobertura mínima e deploy em nuvem. A apresentação
final é em vídeo: ele mostra a falha injetada e a SAGA compensando; não há teste de caos ao vivo.

## Como o sucesso é verificado

- Fluxo ponta a ponta: pedido criado → reserva → cobrança → pedido confirmado.
- Compensação testável: sem vagas ou cobrança recusada → reserva liberada e pedido cancelado.
- Mensagem duplicada entregue duas vezes → efeito aplicado uma única vez.
- Subida reprodutível com `docker compose up --build` e CI verde (build + lint + testes).
