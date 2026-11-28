# ADR-009 — Sessão persistida e HMR isolado do backend

Data: 28/11/2026

## Contexto

Na revisão manual, o site recarregava continuamente e o login não persistia durante a edição de arquivos de servidor/testes.

## Opções consideradas

1. Manter o token apenas em variável de módulo — qualquer reload desloga o usuário.
2. Guardar o token em `localStorage` — sobrevive até ao fechar o navegador.
3. Guardar em `sessionStorage`, restaurar com `/api/auth/me` e impedir que o Vite recarregue a página por mudanças em arquivos que não são cliente.

## Decisão

Adotar a opção 3. `setAuthToken()` grava/remove o token no `sessionStorage`; `App.tsx` restaura a sessão ao montar via `GET /api/auth/me`. `vite.config.ts` ignora no watch `server.ts`, `src/server/**`, testes, docs e artefatos de teste.

## Consequências

- F5/HMR mantém o usuário autenticado; o teste E2E de regressão cobre exatamente esse cenário.
- Abrir outra aba começa uma sessão nova (escopo de aba), evitando vazamento de token.
- Editar backend não provoca mais "page reload" no navegador durante o desenvolvimento.
