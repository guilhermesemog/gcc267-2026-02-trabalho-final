# ADR-014 — Implantação por perfis de serviço e contratos OpenAPI em JSON

Data: 28/11/2026
Situação: Aceita (aprovada em 28/11/2026)

## Contexto

O D3 exige contratos OpenAPI por serviço, testes de contrato e "≥2 serviços implantáveis
sozinhos". Hoje há um único processo Express com os contextos Pedido/Cardápio, Pagamento e
Preparo, três PostgreSQL próprios (ADR-003), BFF único (ADR-004), RabbitMQ e resiliência.
A SAGA chama Pagamento e Preparo por funções em processo, e as fronteiras já foram provadas por
testes (ADR-001). Uma extração HTTP completa exigiria cliente, serialização e revisão das
compensações — risco alto para um único desafio.

## Opções consideradas

1. Perfis por serviço: três entry points/contêineres com `SERVICE_ROLE`, cada um montando
   somente as rotas do seu contexto; BFF permanece no núcleo.
2. Extração HTTP real de Pagamento e Preparo, com a SAGA e o BFF chamando por HTTP.
3. Apenas contratos OpenAPI, sem evidência de implantação independente.

## Decisão

Adotar a opção 1 com contratos da opção 3:

- `SERVICE_ROLE` aceita `nucleo`, `pagamento` e `preparo` (padrão `nucleo` em desenvolvimento).
  Cada perfil monta apenas as rotas do seu contexto mais os health checks; o perfil `nucleo`
  continua com as rotas da SAGA e o BFF.
- O `docker-compose.yml` declara três serviços web independentes (`web-nucleo`,
  `web-pagamento`, `web-preparo`), além dos três bancos, RabbitMQ e Jaeger.
- Contratos OpenAPI 3 são versionados em `contracts/*.json` — JSON para serem lidos por
  `JSON.parse`, sem nova dependência. Os testes de contrato usam `fetch` contra o servidor de
  teste e comparam status e campos das respostas com o contrato.
- **Limitação explícita:** os contextos continuam carregados em todos os processos e a
  comunicação entre eles permanece em processo. "Implantável sozinho" significa container
  independente, com configuração e rotas próprias — não isolamento total de dados/processo.
  Essa limitação será revisada se a extração HTTP for adotada em desafio posterior.

## Consequências

- A rubrica "≥2 serviços implantáveis sozinhos" ganha evidência em `docker compose`, sem
  alterar regras de negócio nem a SAGA já testada.
- `server.ts` precisa ser reorganizado em fábricas de rotas por perfil; os testes atuais
  continuam rodando no perfil padrão `nucleo`.
- Nenhuma dependência nova: contratos em JSON e validação por `fetch` mantêm a esteira leve.

## Registro de implementação (BR-06)

- `SERVICE_ROLE` é lido em `src/server/http/app.ts` (`nucleo` por padrão); um valor inválido aborta a subida. Os entry points `services/{nucleo,pagamento,preparo}.ts` permitem escolher o perfil explicitamente no desenvolvimento local.
- As rotas foram extraídas para fábricas em `src/server/routes/` sem alterar regras de negócio. Por compatibilidade com as suítes atuais, `nucleo` é um superconjunto (monólito: auth, pedido, pagamento, preparo, BFF e SAGA); os perfis `pagamento` e `preparo` montam apenas seu contexto. Health checks comuns a todos e `404` JSON para `/api/*` de outros contextos (antes do catch-all do SPA).
- `contracts/{nucleo,pagamento,preparo,bff}.json` descrevem os endpoints já implementados. `src/server/__tests__/contratos-perfis.test.ts` carrega cada arquivo com `JSON.parse`, sobe os três perfis em portas efêmeras, obtém tokens no núcleo e usa `fetch` para comparar status/campos das respostas com o schema da operação; também verifica que rotas de outros contextos respondem `404`.
- O Compose declara `web-nucleo`, `web-pagamento` e `web-preparo`. Como a autenticação permanece no núcleo, os três perfis compartilham `SESSION_SECRET` e o PostgreSQL do Pedido para validar o mesmo token. Em produção, o segredo deve ser configurado explicitamente.
- **Limitação reafirmada:** contextos carregados em todos os processos e comunicação em processo; "implantável sozinho" = contêiner independente com rotas/configuração próprias, não isolamento total de dados/processo. Extração HTTP (opção 2) continua como trabalho futuro.
