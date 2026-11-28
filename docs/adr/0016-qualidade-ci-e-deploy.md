# ADR-016 — Qualidade, segredos e deploy reproduzível (D8)

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

O D8 exige pipeline completo (build, testes, Sonar, imagem Docker, deploy), varredura de segredos
(gitleaks), cobertura mínima de 70% nas regras de domínio (RNF-08) e README que permita subir o
sistema do zero (RNF-02). RNF-09 exige que tudo seja gratuito, e nenhuma conta/token pode ser
criada sem decisão humana. A CI atual já roda lint, unit, SQL, build e E2E.

## Opções consideradas

1. SonarCloud com `SONAR_TOKEN`/`SONAR_ORGANIZATION` em GitHub Secrets; job condicional que é
   ignorado com aviso quando o token não está configurado. Alternativa: apenas gate local.
2. Cobertura com `@vitest/coverage-v8` (devDependency leve, integrada ao Vitest) ou com
   `NODE_V8_COVERAGE` nativo (sem dependência, porém mais frágil).
3. gitleaks via GitHub Action oficial ou script de varredura simples.
4. Deploy externo em camada gratuita ou README reproduzível com `docker compose`.

## Decisão

Adotar:

- **SonarCloud:** job de CI usando `SONAR_TOKEN` e `SONAR_ORGANIZATION` como GitHub Secrets.
  Sem token, o job é ignorado com aviso — nenhum segredo é versionado e nenhuma conta é criada
  automaticamente. A ativação depende de decisão/configuração humana.
- **Cobertura:** `@vitest/coverage-v8` como `devDependency`, justificada por RNF-08, com script
  `test:coverage` e meta de **70% nas regras de domínio** (`src/server/contexts/**` e
  `src/server/saga/**`). Se a medição inicial ficar abaixo da meta, são necessários testes
  adicionais — nunca rebaixar a meta silenciosamente.
- **gitleaks:** GitHub Action oficial na CI; em repositório privado pode ser necessária licença —
  nesse caso, decisão humana.
- **Deploy:** README reproduzível com `docker compose up --build`, override de portas, health
  checks e roteiro do caos. Deploy em provedor externo fica pendente de escolha de conta/provedor.

## Consequências

- Uma nova `devDependency` e mais etapas na CI; todos os segredos ficam apenas no GitHub.
- A meta de cobertura é verificável localmente e na CI, com evidência numérica.
- Nenhuma conta/cloud é criada sem aprovação; o checklist de deploy externo permanece como
  pendência explícita, não como falsa conformidade.

## Registro de execução (BR-08, 28/11/2026)

- `@vitest/coverage-v8@^3.2.7` adicionado como única devDependency nova; script `test:coverage`
  com `provider: 'v8'`, relatórios `text`/`html`/`lcov` e gate de 70% (linhas, funções, branches
  e statements) por glob em `src/server/contexts/**` e `src/server/saga/**`.
- Medição inicial: 45,61% de linhas em `contexts` — abaixo da meta. Foram escritos testes
  adicionais com pool PostgreSQL simulado (`src/server/__tests__/cobertura-adaptadores-pg.test.ts`);
  a meta permaneceu em 70% e a medição final ficou acima dela (ver brief BR-08).
- CI: etapa de cobertura com publicação do relatório como artefato, job `segredos` com
  `gitleaks/gitleaks-action@v2` e job `sonar` condicionado a `SONAR_TOKEN`/`SONAR_ORGANIZATION`
  (aviso e skip quando ausentes). Segredos referenciados apenas via GitHub Secrets.
- README: `docker compose up --build`, override de portas, health checks, perfis e roteiro do
  caos documentados; badge da CI mantido. Deploy externo continua pendente de decisão humana.
