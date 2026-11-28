# D2 — Monólito modular (explicação para a vitrine)

**O que foi feito:** o servidor Express concentra três módulos com API pública interna — `pedido.ts`, `pagamento.ts`, `preparo.ts` — além de `authContext.ts`. Cada módulo expõe funções e é dono de suas tabelas. Um fluxo ponta a ponta (comanda → pagamento → cozinha) funciona desde cedo.

**Por quê:** a regra do professor é "fronteira primeiro, processo depois". Separar módulos antes de separar processos permite provar as fronteiras com testes e evitar um *monólito distribuído*.

**Evidência:** `src/server/__tests__/arquitetura.test.ts` falha se um módulo importar outro ou usar tabela alheia; `docs/dominio/event-storming.md` e `docs/dominio/c4.md` mostram eventos, comandos e agregados.

**Como verificar:** `npm test` (teste de arquitetura incluído).
