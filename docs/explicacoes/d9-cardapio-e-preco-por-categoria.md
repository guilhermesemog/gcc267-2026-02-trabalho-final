# D9 — Cardápio por data/refeição e preço por categoria (BR-02 / ADR-012)

**O que foi feito:** o cardápio deixou de ser implícito. Agora há cadastro de pratos e cardápios
de uma data com refeição (`almoço` ou `jantar`), com preço explícito para aluno, servidor e
visitante no banco do Pedido. A consulta `GET /api/pedido/cardapio?data=&refeicao=` filtra os itens
e a SAGA recusa, antes de reservar ou cobrar, itens fora do cardápio e categorias sem preço.

**Por quê:** o RU cobra valores diferentes conforme o vínculo do comensal, e um prato só pode ser
pedido no cardápio da data/refeição em que foi servido. Derivar a categoria do `vinculo` evita
mexer em autenticação/login; calcular o preço no Pedido mantém o Pagamento sem conhecer categorias.

**Como funciona:** `derivarCategoriaComensal` normaliza o vínculo (case-insensitive, sem acentos):
`Discente` → `ALUNO`, `Docente`/`Técnico` → `SERVIDOR`, demais → `VISITANTE`. A rota HTTP informa
vínculo, data e refeição ao contexto Pedido via `AsyncLocalStorage`; `montarItensComanda` valida
item/disponibilidade/preço e devolve o total calculado, que é o único valor enviado ao Pagamento.

**Como verificar:** com perfil de gestão, cadastre um prato
(`POST /api/pedido/cardapio/pratos`) e monte um cardápio
(`POST /api/pedido/cardapio/montar` com `precos: { ALUNO, SERVIDOR, VISITANTE }`). Consulte o
cardápio filtrado e faça pedidos com contas de aluno e docente: os totais diferem. Removendo o
preço de `SERVIDOR`, o pedido docente retorna `PRECO_NAO_CADASTRADO` sem débito nem reserva.

**Limitações:** o preço é por cardápio/categoria (ADR-012), não por prato; os endpoints legados de
refeições continuam funcionando como compatibilidade e espelham o cadastro no cardápio do dia.
