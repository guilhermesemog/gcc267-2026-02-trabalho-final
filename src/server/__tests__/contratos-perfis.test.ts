import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  criarApp,
  inicializarContextos,
  normalizarPapel,
  type ServiceRole,
} from '../http/app';

// BR-06/ADR-014: contratos OpenAPI 3 em JSON e validação do comportamento real por fetch.

interface Schema {
  type?: string;
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
}

interface Contrato {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { schema?: Schema }> }> }>>;
}

const DIRETORIO_CONTRATOS = path.resolve(process.cwd(), 'contracts');
const SENHA = 'Contrato123!';
const ALUNO = 'ana.clara@estudante.ufla.br';
const GESTOR = 'gestor@ru.ufla.br';
const COZINHA = 'cozinha@ru.ufla.br';

function carregarContrato(nome: string): Contrato {
  const conteudo = readFileSync(path.join(DIRETORIO_CONTRATOS, `${nome}.json`), 'utf8');
  const contrato = JSON.parse(conteudo) as Contrato;
  expect(contrato.openapi, `${nome}.json deve ser OpenAPI 3`).toMatch(/^3\./);
  expect(contrato.info?.title).toBeTruthy();
  expect(contrato.paths).toBeTruthy();
  return contrato;
}

function validarCorpo(schema: Schema | undefined, corpo: unknown, rotulo: string): void {
  if (!schema) return;
  if (schema.type === 'object') {
    expect(corpo, rotulo).not.toBeNull();
    expect(typeof corpo, rotulo).toBe('object');
    expect(Array.isArray(corpo), rotulo).toBe(false);
    const objeto = corpo as Record<string, unknown>;
    for (const campo of schema.required ?? []) {
      expect(objeto, `${rotulo}.${campo}`).toHaveProperty(campo);
    }
    for (const [campo, definicao] of Object.entries(schema.properties ?? {})) {
      if (objeto[campo] !== undefined) {
        validarCorpo(definicao, objeto[campo], `${rotulo}.${campo}`);
      }
    }
  } else if (schema.type === 'array') {
    expect(Array.isArray(corpo), rotulo).toBe(true);
    if (schema.items && Array.isArray(corpo) && corpo.length > 0) {
      validarCorpo(schema.items, corpo[0], `${rotulo}[0]`);
    }
  } else if (schema.type === 'string') {
    expect(typeof corpo, rotulo).toBe('string');
  } else if (schema.type === 'boolean') {
    expect(typeof corpo, rotulo).toBe('boolean');
  } else if (schema.type === 'number' || schema.type === 'integer') {
    expect(typeof corpo, rotulo).toBe('number');
  }
}

function validarResposta(
  contrato: Contrato,
  metodo: string,
  caminhoContrato: string,
  status: number,
  corpo: unknown
): void {
  const operacao = contrato.paths[caminhoContrato]?.[metodo];
  expect(operacao, `operação ${metodo} ${caminhoContrato} deve estar no contrato`).toBeTruthy();
  const resposta = operacao!.responses[String(status)];
  expect(resposta, `resposta ${status} de ${metodo} ${caminhoContrato} deve estar no contrato`).toBeTruthy();
  validarCorpo(
    resposta!.content?.['application/json']?.schema,
    corpo,
    `${metodo} ${caminhoContrato} -> ${status}`
  );
}

async function request(
  base: string,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown
): Promise<{ status: number; body: unknown }> {
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
  });
  const texto = await resposta.text();
  let json: unknown = null;
  if (texto) {
    try {
      json = JSON.parse(texto);
    } catch {
      json = texto;
    }
  }
  return { status: resposta.status, body: json };
}

async function obterToken(base: string, email: string): Promise<string> {
  const claim = await request(base, 'POST', '/api/auth/claim-password', undefined, {
    email,
    senha: SENHA,
  });
  if (claim.status >= 200 && claim.status < 300) {
    return (claim.body as { token: string }).token;
  }
  const login = await request(base, 'POST', '/api/auth/login', undefined, {
    email,
    senha: SENHA,
  });
  expect(login.status, `login de ${email}`).toBe(200);
  return (login.body as { token: string }).token;
}

function ok(resposta: { status: number }): boolean {
  return resposta.status >= 200 && resposta.status < 300;
}

describe('BR-06 — contratos OpenAPI e perfis de serviço', () => {
  const servidores: Partial<Record<ServiceRole, Server>> = {};
  const bases: Partial<Record<ServiceRole, string>> = {};
  let tokens: { aluno: string; gestor: string; cozinha: string };

  beforeAll(async () => {
    await inicializarContextos();
    for (const papel of ['nucleo', 'pagamento', 'preparo'] as const) {
      const app = await criarApp({ role: papel, withFrontend: false });
      const servidor = await new Promise<Server>((resolve) => {
        const ouvindo = app.listen(0, '127.0.0.1', () => resolve(ouvindo));
      });
      servidores[papel] = servidor;
      const endereco = servidor.address();
      if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
      bases[papel] = `http://127.0.0.1:${endereco.port}`;
    }
    tokens = {
      aluno: await obterToken(bases.nucleo!, ALUNO),
      gestor: await obterToken(bases.nucleo!, GESTOR),
      cozinha: await obterToken(bases.nucleo!, COZINHA),
    };
  });

  afterAll(async () => {
    await Promise.all(
      Object.values(servidores).map(
        (servidor) =>
          new Promise<void>((resolve, reject) => {
            servidor!.close((err) => (err ? reject(err) : resolve()));
          })
      )
    );
  });

  it('carrega os quatro contratos por JSON.parse com os endpoints implementados', () => {
    const esperados: Record<string, string[]> = {
      nucleo: [
        '/api/pedido/cardapio',
        '/api/pedido/cardapio/montar',
        '/api/pedido/comandas',
        '/api/saga/fazer-pedido',
        '/api/saga/execucoes',
        '/api/bff/meus-pedidos',
        '/api/pagamento/carteira/{usuarioId}/reconstruir',
      ],
      pagamento: [
        '/api/pagamento/carteira',
        '/api/pagamento/carteira/recarga',
        '/api/pagamento/carteira/{usuarioId}/reconstruir',
        '/api/pagamento/servico-status',
        '/api/pagamento/simulacao-falha',
      ],
      preparo: [
        '/api/preparo/turnos',
        '/api/preparo/fila',
        '/api/preparo/fila/{id}/status',
        '/api/preparo/balcao/retirada',
      ],
      bff: ['/api/bff/meus-pedidos', '/api/bff/painel-turno/{turnoId}', '/api/bff/reconstruir'],
    };
    for (const [nome, caminhos] of Object.entries(esperados)) {
      const contrato = carregarContrato(nome);
      for (const caminho of caminhos) {
        expect(contrato.paths[caminho], `${nome}.json deve descrever ${caminho}`).toBeTruthy();
      }
    }
  });

  it('normaliza SERVICE_ROLE com padrão nucleo e rejeita perfis desconhecidos', () => {
    expect(normalizarPapel(undefined)).toBe('nucleo');
    expect(normalizarPapel('pagamento')).toBe('pagamento');
    expect(normalizarPapel('preparo')).toBe('preparo');
    expect(() => normalizarPapel('inexistente')).toThrow(/SERVICE_ROLE/);
  });

  it('núcleo responde conforme o contrato (cardápio, SAGA, BFF e health)', async () => {
    const contrato = carregarContrato('nucleo');
    const contratoBff = carregarContrato('bff');
    const base = bases.nucleo!;

    const cardapio = await request(base, 'GET', '/api/pedido/cardapio', tokens.aluno);
    expect(cardapio.status).toBe(200);
    validarResposta(contrato, 'get', '/api/pedido/cardapio', 200, cardapio.body);

    const invalido = await request(base, 'GET', '/api/pedido/cardapio?data=2026-13-40', tokens.aluno);
    expect(invalido.status).toBe(400);
    validarResposta(contrato, 'get', '/api/pedido/cardapio', 400, invalido.body);

    const execucoes = await request(base, 'GET', '/api/saga/execucoes', tokens.gestor);
    expect(execucoes.status).toBe(200);
    validarResposta(contrato, 'get', '/api/saga/execucoes', 200, execucoes.body);

    const meusPedidos = await request(base, 'GET', '/api/bff/meus-pedidos', tokens.aluno);
    expect(meusPedidos.status).toBe(200);
    validarResposta(contratoBff, 'get', '/api/bff/meus-pedidos', 200, meusPedidos.body);

    const vivo = await request(base, 'GET', '/health/live');
    expect(vivo.status).toBe(200);
    validarResposta(contrato, 'get', '/health/live', 200, vivo.body);
  });

  it('perfil núcleo mantém o monólito completo (pagamento, preparo, BFF e SAGA)', async () => {
    const base = bases.nucleo!;
    const carteira = await request(base, 'GET', '/api/pagamento/carteira', tokens.aluno);
    expect(carteira.status).toBe(200);
    const turnos = await request(base, 'GET', '/api/preparo/turnos', tokens.aluno);
    expect(turnos.status).toBe(200);
  });

  it('pagamento responde conforme o contrato e não expõe rotas de outros contextos', async () => {
    const contrato = carregarContrato('pagamento');
    const base = bases.pagamento!;

    const carteira = await request(base, 'GET', '/api/pagamento/carteira', tokens.aluno);
    expect(carteira.status).toBe(200);
    validarResposta(contrato, 'get', '/api/pagamento/carteira', 200, carteira.body);

    const recarga = await request(base, 'POST', '/api/pagamento/carteira/recarga', tokens.aluno, {
      valor: 10,
    });
    expect(recarga.status).toBe(200);
    validarResposta(contrato, 'post', '/api/pagamento/carteira/recarga', 200, recarga.body);

    const status = await request(base, 'GET', '/api/pagamento/servico-status', tokens.gestor);
    expect(status.status).toBe(200);
    validarResposta(contrato, 'get', '/api/pagamento/servico-status', 200, status.body);

    for (const caminho of ['/api/pedido/cardapio', '/api/saga/execucoes', '/api/bff/meus-pedidos']) {
      const alheia = await request(base, 'GET', caminho, tokens.aluno);
      expect(alheia.status, `${caminho} não deve existir no perfil pagamento`).toBe(404);
    }
    const vivo = await request(base, 'GET', '/health/live');
    expect(vivo.status).toBe(200);
    expect(servidores.pagamento).toBeTruthy();
  });

  it('preparo responde conforme o contrato e não expõe rotas de outros contextos', async () => {
    const contrato = carregarContrato('preparo');
    const base = bases.preparo!;

    const turnos = await request(base, 'GET', '/api/preparo/turnos', tokens.aluno);
    expect(turnos.status).toBe(200);
    validarResposta(contrato, 'get', '/api/preparo/turnos', 200, turnos.body);

    const fila = await request(base, 'GET', '/api/preparo/fila', tokens.cozinha);
    expect(fila.status).toBe(200);
    validarResposta(contrato, 'get', '/api/preparo/fila', 200, fila.body);

    const retirada = await request(base, 'POST', '/api/preparo/balcao/retirada', tokens.cozinha, {
      codigo: '',
    });
    expect(retirada.status).toBe(400);
    validarResposta(contrato, 'post', '/api/preparo/balcao/retirada', 400, retirada.body);

    for (const caminho of ['/api/pagamento/carteira', '/api/saga/execucoes', '/api/bff/meus-pedidos']) {
      const alheia = await request(base, 'GET', caminho, tokens.aluno);
      expect(alheia.status, `${caminho} não deve existir no perfil preparo`).toBe(404);
    }
    const pronto = await request(base, 'GET', '/health/ready');
    expect([200, 503]).toContain(pronto.status);
    validarResposta(
      carregarContrato('preparo'),
      'get',
      '/health/ready',
      pronto.status,
      pronto.body
    );
    expect(ok(pronto)).toBe(pronto.status === 200);
  });

  it('devolve 404 JSON para rotas alheias mesmo com o frontend de produção ativo', async () => {
    const noEnvAnterior = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    let servidor: Server | undefined;
    try {
      const app = await criarApp({ role: 'pagamento', withFrontend: true });
      servidor = await new Promise<Server>((resolve) => {
        const ouvindo = app.listen(0, '127.0.0.1', () => resolve(ouvindo));
      });
      const endereco = servidor.address();
      if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
      const base = `http://127.0.0.1:${endereco.port}`;
      const alheia = await request(base, 'GET', '/api/saga/execucoes', tokens.gestor);
      expect(alheia.status).toBe(404);
      expect(alheia.body).toMatchObject({ error: expect.any(String) });
    } finally {
      if (servidor) {
        await new Promise<void>((resolve) => servidor!.close(() => resolve()));
      }
      if (noEnvAnterior === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = noEnvAnterior;
    }
  });

  it('replay da carteira está nos contratos e responde nos perfis núcleo e pagamento', async () => {
    const caminhoContrato = '/api/pagamento/carteira/{usuarioId}/reconstruir';
    const caminho = '/api/pagamento/carteira/aluno-01/reconstruir';
    for (const papel of ['nucleo', 'pagamento'] as const) {
      const contrato = carregarContrato(papel);
      const base = bases[papel]!;

      const semToken = await request(base, 'POST', caminho);
      expect(semToken.status, `${papel}: 401`).toBe(401);
      validarResposta(contrato, 'post', caminhoContrato, 401, semToken.body);

      const semPermissao = await request(base, 'POST', caminho, tokens.aluno);
      expect(semPermissao.status, `${papel}: 403`).toBe(403);
      validarResposta(contrato, 'post', caminhoContrato, 403, semPermissao.body);

      const autorizado = await request(base, 'POST', caminho, tokens.gestor);
      expect(autorizado.status, `${papel}: 200`).toBe(200);
      validarResposta(contrato, 'post', caminhoContrato, 200, autorizado.body);

      const inexistente = await request(
        base,
        'POST',
        '/api/pagamento/carteira/usuario-inexistente/reconstruir',
        tokens.gestor
      );
      expect(inexistente.status, `${papel}: 404`).toBe(404);
      validarResposta(contrato, 'post', caminhoContrato, 404, inexistente.body);
    }
  });

  it('exige autenticação nas rotas de contexto de cada perfil', async () => {
    const contratoPagamento = carregarContrato('pagamento');
    const contratoPreparo = carregarContrato('preparo');
    const semTokenPagamento = await request(
      bases.pagamento!,
      'GET',
      '/api/pagamento/carteira'
    );
    expect(semTokenPagamento.status).toBe(401);
    validarResposta(contratoPagamento, 'get', '/api/pagamento/carteira', 401, semTokenPagamento.body);

    const semTokenPreparo = await request(bases.preparo!, 'GET', '/api/preparo/fila');
    expect(semTokenPreparo.status).toBe(401);
    validarResposta(contratoPreparo, 'get', '/api/preparo/fila', 401, semTokenPreparo.body);
  });
});
