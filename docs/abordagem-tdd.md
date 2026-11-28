# Abordagem TDD e construção incremental

Este documento registra **como** o RU Digital foi construído até aqui: um requisito por iteração, sempre com teste falhando antes da implementação, verificação automática em camadas e validação manual antes de avançar. Ele complementa `docs/progresso.md`.

## 1. Princípios adotados

1. **Rede de segurança primeiro.** Antes de mudar qualquer regra de negócio, escrevemos testes de *caracterização* do comportamento já existente (comandas, cobrança, estorno, fila, SAGA). Assim, qualquer regressão aparecia imediatamente.
2. **Um requisito por iteração.** Cada iteração produziu: teste(s) vermelho(s) → implementação mínima → testes verdes → verificação manual → documentação/ADR.
3. **Teste observável.** Priorizamos o efeito visível (saldo, status da comanda, vagas, código de retirada, resposta HTTP) em vez de detalhes internos.
4. **Simulação de dependências.** Falhas difíceis de reproduzir foram forçadas com `vi.mock` (ex.: derrubar a etapa de Preparo da SAGA) ou com a flag de indisponibilidade do Pagamento.
5. **Nenhuma suíte foi removida ou enfraquecida.** Quando o comportamento mudou intencionalmente (ordem da SAGA), os testes de caracterização foram **atualizados para o novo contrato**, nunca apagados.
6. **Camadas complementares.** Unitário/SQL/E2E cobrem riscos diferentes; nenhuma substitui a outra.

## 2. Camadas de teste

| Camada | Ferramenta | O que prova | Como rodar |
|---|---|---|---|
| Unitário / caracterização | Vitest (modo memória) | regras de domínio, estados, compensações, projeção e replay | `npm test` |
| Integração SQL | Vitest + 3 PostgreSQL do Compose | tabelas, `FOR UPDATE`, unique constraint, migrações `ALTER TABLE`, 200 reservas concorrentes | `npm run test:pg` |
| Arquitetura | Vitest + `node:fs` | nenhum contexto importa outro nem acessa tabela alheia; o verificador se auto-testa com uma violação sintética | `npm test` (arquivo `arquitetura.test.ts`) |
| Ponta a ponta | Playwright (Chromium) | login, primeiro acesso, pedido, compensação, cozinha, retirada duplicada, replay e sessão após F5 | `npm run test:e2e` |
| Tipos e build | `tsc --noEmit`, Vite | compatibilidade estática e bundle de produção | `npm run lint`, `npm run build` |

O Vitest usa `vitest.config.ts` com `include: ['src/**/*.test.ts']`, para não confundir `.spec.ts` do Playwright com testes unitários. O Playwright sobe uma instância isolada na porta **3100**, sem interferir na instância manual da porta **3000**.

## 3. Histórico incremental (evidências do vermelho → verde)

| Etapa | Teste escrito primeiro (vermelho) | Implementação que o fez passar |
|---|---|---|
| **0 — Rede de segurança** | 15 testes de caracterização dos contextos e da SAGA, incluindo falha de Preparo forçada por mock | nenhuma mudança de negócio; apenas Vitest e scripts |
| **1 — Idempotência + ledger** | 5 testes: cobrança repetida, tentativa diferente, recusa repetida após recarga, estorno repetido, ordem do ledger. **4 falharam** | `pagamentos` com chave única, `ledger`, `paymentAttemptId` na SAGA |
| **2a — Turnos e reserva** | 5 testes: vagas, idempotência da reserva, sem vagas, 5 concorrentes para 2 vagas, expiração com relógio falso. **5 falharam** | `turnos`, `reservas`, `SELECT ... FOR UPDATE`, limpeza de expiradas |
| **2b — SAGA reordenada** | testes atualizados para 4 etapas no sucesso, 5 na recusa, 7 na falha da cozinha e cenário `SEM_VAGAS`. **4 falharam** | reserva antes da cobrança, status `FALHOU`, compensações adicionais |
| **3 — Retirada e cancelamento** | 7 testes: código único, retirada duplicada, retirada prematura, estorno no cancelamento, idempotência do cancelamento, autorização, prazo de 15 min. **2 falharam após a primeira rodada** (turno padrão vencido) | `codigoRetirada`, saga de cancelamento, turno futuro no helper de teste |
| **4 — CQRS/replay** | 4 testes com import de módulo inexistente (suíte nem carregava) | event store, projeção, `obterMeusPedidos`, `obterPainelTurno`, `reconstruirReadModel` |
| **5 — E2E e bug do login** | E2E de regressão: login → `page.reload()` → navegação visível. **Falhou exatamente no reload** | token no `sessionStorage`, restauração via `/api/auth/me`, Vite `watch.ignored` |
| **6 — BR-04** | teste de arquitetura com violação sintética para provar que o verificador detecta erro | ADRs, C4, Event Storming, CI, explicações e teste de arquitetura |

Problemas reais que **só apareceram nos testes SQL** e foram corrigidos antes de avançar:
- `criarTurno` não gerava `id` (violação de `NOT NULL`);
- DDL concorrente entre arquivos de integração (agora `npm run test:pg` roda em série);
- coluna `DATE` do PostgreSQL chegava como objeto `Date`, não string;
- tabelas antigas não recebiam `codigo_retirada` com `CREATE TABLE IF NOT EXISTS` → migração `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.

## 4. Como replicar o ciclo para o próximo requisito

```text
1. Escrever o teste que descreve o novo comportamento e rodá-lo:
   → confirmar que FALHA (vermelho). Se passar, o teste não prova a mudança.
2. Implementar o mínimo necessário no módulo dono do comportamento.
3. Rodar a suíte pertinente até ficar verde; rodar também as suítes anteriores.
4. Validar o efeito observável (HTTP/UI) sem alterar o contrato existente.
5. Atualizar ADR, README, docs/explicacoes e docs/progresso.
6. Fazer commit pequeno em Conventional Commits e deixar a CI validar.
```

Exemplo concreto (BR-01): escrever primeiro o teste "derrubar o broker durante a gravação não perde evento" e o de "mensagem duplicada aplica efeito único"; só depois introduzir RabbitMQ, outbox e `processed_messages`.

## 5. Guias de execução

- Cada tarefa pendente tem um brief isolado em `docs/briefs/` e segue `docs/agentes/diretrizes-operario.md`.
- O brief é atualizado pelo executor com `Em andamento` e, ao final, `Implementada — aguardando revisão/integração`; `Concluída` cabe somente ao orquestrador após revisão e merge.
- Worktrees exclusivos só após a **brief primária de orquestração** (inventário de `git status`, `git branch`, `git worktree list` e verificação de sujeira).
- Nenhuma tarefa deve alterar `docs/agentes/` sem autorização explícita.

## 6. Estado atual das suítes

| Comando | Resultado registrado |
|---|---|
| `npm run lint` | ✅ |
| `npm test` | 40 passaram · 7 SQL ignorados |
| `npm run test:pg` | 7 passaram |
| `npm run test:e2e` | 4 passaram |
| `npm run build` | ✅ |

A CI no PR #1 executa todas elas, com três serviços PostgreSQL.
