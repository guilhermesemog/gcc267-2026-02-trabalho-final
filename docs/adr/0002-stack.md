# ADR-002 — Stack tecnológica

Data: 28/11/2026

## Contexto

O projeto roda em máquinas com 8 GB de RAM; a especificação sugere TypeScript/Node 22 e stack leve, alterável por ADR.

## Opções consideradas

1. Java 21 + Spring Boot — alinhado ao livro de Richardson, maior consumo de memória.
2. TypeScript + Node 22, Express, React/Vite/Tailwind, PostgreSQL 16, Vitest e Playwright.
3. NestJS/Fastify — mais estrutura, porém mais abstrações para uma equipe de estudantes.

## Decisão

Usar **TypeScript + Node 22+**, Express no servidor, React/Vite/Tailwind no front, PostgreSQL 16 por contexto (com fallback em memória), **Vitest** para unit/integração e **Playwright** para E2E.

## Consequências

- `npm run lint` (tsc), `npm test`, `npm run test:pg`, `npm run test:e2e` e `npm run build` formam a esteira local e na CI.
- Fallback em memória permite subir sem Docker; `docker compose up --build` sobe os três bancos.
- Bibliotecas "mágicas" evitadas: o código prioriza funções explícitas e nomes claros para a vitrine.
