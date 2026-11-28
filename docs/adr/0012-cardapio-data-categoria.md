# ADR-012 — Cardápio por data/refeição e preço por categoria de comensal

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

RF-01 a RF-05 exigem cadastro de pratos, cardápio de uma data e refeição (almoço/jantar) e preço
por categoria de comensal (aluno, servidor, visitante). Hoje `refeicoes` tem um preço único, sem
vínculo com data/refeição. `RoleUsuario` contém apenas `aluno`, `cozinha` e `gestao`, mas o campo
`vinculo` já distingue "Discente · …", "Docente · …" e "Técnico Administrativo · …". A fronteira
Cardápio permanece no contexto Pedido enquanto o monólito modular vive (ADR-001/ADR-003).

## Opções consideradas

1. Categoria derivada do `vinculo` — regra determinística, sem mexer em autenticação ou login.
2. Campo `categoriaComensal` explícito na conta — semanticamente correto, porém amplia o escopo
   para auth, seed e telas.
3. Categoria escolhida pelo comensal no pedido — simples, mas autodeclarada.

Para a precificação: (a) valor explícito por categoria em `precos(cardapio_id, categoria, valor)`;
(b) multiplicadores sobre um preço base; (c) manter preço único.

## Decisão

Adotar a opção 1 para a categoria e a opção (a) para o preço:

- Modelar `pratos`, `cardapios`, `cardapio_itens` e `precos` no banco do Pedido, com data e
  refeição no cardápio e `UNIQUE (cardapio_id, categoria)` em `precos`.
- Derivar a categoria no momento do pedido, de forma determinística e case-insensitive sobre
  `vinculo`: "Discente" → `ALUNO`; "Docente" ou "Técnico" → `SERVIDOR`; demais casos (incluindo
  "Visitante") → `VISITANTE`.
- Se não houver preço cadastrado para a categoria derivada, recusar o pedido **antes** de reservar
  porção ou cobrar, com código `PRECO_NAO_CADASTRADO`.
- O contexto Pedido calcula o valor e o envia ao Pagamento, que continua sem conhecer categorias.
- O seed idempotente cria o cardápio do dia com preços para as três categorias, preservando o
  fluxo feliz e os testes E2E atuais.
- `valor` permanece número com duas casas decimais, compatível com os contratos atuais.

## Consequências

- Nenhuma alteração em autenticação, seed de contas ou tela de login; mudanças em `vinculo`
  alteram a categoria calculada no pedido seguinte.
- Pedidos de servidor e visitante podem ter valores diferentes do de aluno, atendendo ao RF-03.
- Um cardápio sem preço para uma categoria gera falha explícita e nenhuma cobrança — o cenário
  negativo é testável sem depender do gateway.
- É necessário migrar/seedar os dados atuais para que o cardápio por data/refeição não quebre os
  testes existentes.
