import express from 'express';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  criarCircuitoPagamentoHttp,
  type CircuitoPagamentoHttp,
} from '../clients/pagamento';
import {
  criarCircuitoPreparoHttp,
  type CircuitoPreparoHttp,
} from '../clients/preparo';
import { executarComContexto, middlewareObservabilidade } from '../db/observabilidade';
import {
  obterMeusPedidosBff,
  obterPainelTurnoBff,
  resetCircuitosBff,
  type CircuitosBff,
} from '../readmodel/bff';
import { registrarAliasesSpecMinima } from '../routes/specMinima';

/**
 * BR-13/ADR-019 — as consultas do BFF aos serviços passam pelo opossum.
 * Servidores falsos usam os próprios contextos/rotas internas: sem rede externa.
 */

interface ChamadaRegistrada {
  caminho: string;
  correlationId: string | undefined;
}

interface ServicosFalsos {
  base: string;
  chamadas: ChamadaRegistrada[];
  pagamentoOk: boolean;
  preparoOk: boolean;
  fechar(): Promise<void>;
}

async function subirServicosFalsos(): Promise<ServicosFalsos> {
  const chamadas: ChamadaRegistrada[] = [];
  const estado = { pagamentoOk: true, preparoOk: true };
  const servidor: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    chamadas.push({
      caminho: url.pathname,
      correlationId:
        typeof req.headers['x-correlation-id'] === 'string'
          ? req.headers['x-correlation-id']
          : undefined,
    });
    const json = (status: number, corpo: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(corpo));
    };
    if (req.method === 'GET' && url.pathname.startsWith('/internal/pagamento/perfil/')) {
      if (!estado.pagamentoOk) return json(503, { error: 'Pagamento fora' });
      return json(200, { id: decodeURIComponent(url.pathname.split('/').pop() ?? '') });
    }
    if (req.method === 'GET' && url.pathname === '/internal/preparo/fila') {
      if (!estado.preparoOk) return json(503, { error: 'Preparo fora' });
      return json(200, { fila: [] });
    }
    return json(404, { error: 'Rota não encontrada.' });
  });
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const endereco = servidor.address();
  if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
  return {
    base: `http://127.0.0.1:${endereco.port}`,
    chamadas,
    get pagamentoOk() {
      return estado.pagamentoOk;
    },
    set pagamentoOk(valor: boolean) {
      estado.pagamentoOk = valor;
    },
    get preparoOk() {
      return estado.preparoOk;
    },
    set preparoOk(valor: boolean) {
      estado.preparoOk = valor;
    },
    async fechar() {
      servidor.closeAllConnections?.();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
    },
  };
}

async function subirGateway() {
  const app = express();
  app.use(express.json());
  app.use(middlewareObservabilidade());
  registrarAliasesSpecMinima(app);
  const servidor = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => servidor.once('listening', () => resolve()));
  const endereco = servidor.address();
  if (!endereco || typeof endereco === 'string') throw new Error('Porta de teste indisponível.');
  return {
    base: `http://127.0.0.1:${endereco.port}`,
    async fechar() {
      servidor.closeAllConnections?.();
      await new Promise<void>((resolve) => servidor.close(() => resolve()));
    },
  };
}

const opcoesDeTeste = {
  volumeThreshold: 2,
  errorThresholdPercentage: 50,
  // Janela longa o bastante para o retry/backoff não transformar a 3ª chamada em sonda.
  resetTimeout: 300,
  rollingCountTimeout: 1_000,
  rollingCountBuckets: 10,
  timeout: 100,
};

const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type RegistroLog = {
  mensagem: string;
  correlationId: string | null;
  [chave: string]: unknown;
};

describe('BR-13 — circuit breaker com opossum no BFF', () => {
  const urlsAnteriores = {
    pagamento: process.env.PAGAMENTO_URL,
    preparo: process.env.PREPARO_URL,
    timeoutPagamento: process.env.PAGAMENTO_TIMEOUT_MS,
    timeoutPreparo: process.env.PREPARO_TIMEOUT_MS,
  };
  let servicos: ServicosFalsos;

  beforeEach(async () => {
    servicos = await subirServicosFalsos();
    process.env.PAGAMENTO_URL = servicos.base;
    process.env.PREPARO_URL = servicos.base;
    delete process.env.PAGAMENTO_TIMEOUT_MS;
    delete process.env.PREPARO_TIMEOUT_MS;
    resetCircuitosBff();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    resetCircuitosBff();
    for (const [chave, valor] of Object.entries({
      PAGAMENTO_URL: urlsAnteriores.pagamento,
      PREPARO_URL: urlsAnteriores.preparo,
      PAGAMENTO_TIMEOUT_MS: urlsAnteriores.timeoutPagamento,
      PREPARO_TIMEOUT_MS: urlsAnteriores.timeoutPreparo,
    })) {
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
    await servicos.fechar();
  });

  it('fechado → aberto → meio-aberto → fechado no BFF, com fail-fast em circuito aberto', async () => {
    const circuito: CircuitoPagamentoHttp = criarCircuitoPagamentoHttp(opcoesDeTeste);
    const dependencias: CircuitosBff = { pagamento: circuito };
    servicos.pagamentoOk = false;

    expect(circuito.estado).toBe('closed');
    expect((await obterMeusPedidosBff('aluno-01', dependencias)).degradado).toBe(true);
    expect((await obterMeusPedidosBff('aluno-01', dependencias)).degradado).toBe(true);
    expect(circuito.estado).toBe('open');
    const httpAoAbrir = servicos.chamadas.filter((chamada) =>
      chamada.caminho.startsWith('/internal/pagamento/perfil/')
    ).length;

    const degradada = await obterMeusPedidosBff('aluno-01', dependencias);
    expect(degradada.degradado).toBe(true);
    expect(degradada.aviso).toMatch(/pagamento/i);
    // `opossum` contabiliza o fire mesmo ao rejeitar: a evidência de fail-fast é
    // o reject sem nova chamada HTTP ao serviço.
    expect(circuito.estatisticasOpossum.rejects).toBe(1);
    expect(circuito.metricas.chamadasSuprimidas).toBe(1);
    expect(
      servicos.chamadas.filter((chamada) =>
        chamada.caminho.startsWith('/internal/pagamento/perfil/')
      ).length
    ).toBe(httpAoAbrir);

    await dormir(350);
    expect(circuito.estado).toBe('half-open');
    servicos.pagamentoOk = true;
    const recuperada = await obterMeusPedidosBff('aluno-01', dependencias);
    expect(recuperada.degradado).toBe(false);
    expect(circuito.estado).toBe('closed');
    circuito.shutdown();
  });

  it('com Pagamento e Preparo fora, /bff/meus-pedidos responde 200 com aviso (sem 500)', async () => {
    servicos.pagamentoOk = false;
    servicos.preparoOk = false;
    const gateway = await subirGateway();
    try {
      const resposta = await fetch(`${gateway.base}/bff/meus-pedidos`, {
        headers: { comensalId: 'aluno-01' },
      });
      expect(resposta.status).toBe(200);
      const corpo = (await resposta.json()) as {
        pedidos: unknown[];
        degradado: boolean;
        aviso?: string;
      };
      expect(corpo.degradado).toBe(true);
      expect(corpo.aviso).toMatch(/pagamento/i);
      expect(corpo.aviso).toMatch(/preparo/i);
      expect(Array.isArray(corpo.pedidos)).toBe(true);
    } finally {
      await gateway.fechar();
    }
  });

  it('o circuito do BFF para Preparo também abre e recupera pelo painel do turno', async () => {
    const circuito: CircuitoPreparoHttp = criarCircuitoPreparoHttp(opcoesDeTeste);
    const dependencias: CircuitosBff = { preparo: circuito };
    servicos.preparoOk = false;

    expect((await obterPainelTurnoBff('turno-inexistente', dependencias)).degradado).toBe(true);
    expect((await obterPainelTurnoBff('turno-inexistente', dependencias)).degradado).toBe(true);
    expect(circuito.estado).toBe('open');
    const httpAoAbrir = servicos.chamadas.filter(
      (chamada) => chamada.caminho === '/internal/preparo/fila'
    ).length;
    expect(
      (await obterPainelTurnoBff('turno-inexistente', dependencias)).aviso
    ).toMatch(/preparo/i);
    expect(circuito.estatisticasOpossum.rejects).toBe(1);
    expect(
      servicos.chamadas.filter((chamada) => chamada.caminho === '/internal/preparo/fila').length
    ).toBe(httpAoAbrir);

    await dormir(350);
    expect(circuito.estado).toBe('half-open');
    servicos.preparoOk = true;
    expect((await obterPainelTurnoBff('turno-inexistente', dependencias)).degradado).toBe(false);
    expect(circuito.estado).toBe('closed');
    circuito.shutdown();
  });

  it('mantém o correlation-id nas chamadas HTTP e nos logs JSON de degradação', async () => {
    const registros: RegistroLog[] = [];
    vi.spyOn(console, 'log').mockImplementation((linha: unknown) => {
      registros.push(JSON.parse(String(linha)) as RegistroLog);
    });
    servicos.pagamentoOk = false;
    const circuito = criarCircuitoPagamentoHttp(opcoesDeTeste);

    await executarComContexto({ correlationId: 'CORR-BR13-LOG' }, () =>
      obterMeusPedidosBff('aluno-01', { pagamento: circuito })
    );
    circuito.shutdown();

    expect(
      servicos.chamadas.some(
        (chamada) =>
          chamada.caminho.startsWith('/internal/pagamento/perfil/') &&
          chamada.correlationId === 'CORR-BR13-LOG'
      )
    ).toBe(true);
    const circuitoLog = registros.find(
      (registro) => registro.mensagem === 'bff.circuito.pagamento'
    );
    expect(circuitoLog).toMatchObject({ correlationId: 'CORR-BR13-LOG', level: 'warn' });
    const degradado = registros.find((registro) => registro.mensagem === 'bff.degradado');
    expect(degradado).toMatchObject({ correlationId: 'CORR-BR13-LOG', level: 'warn' });

    // O mesmo identificador chega à consulta do Preparo no caminho do painel.
    const circuitoPreparo = criarCircuitoPreparoHttp(opcoesDeTeste);
    await executarComContexto({ correlationId: 'CORR-BR13-LOG' }, () =>
      obterPainelTurnoBff('turno-inexistente', { preparo: circuitoPreparo })
    );
    circuitoPreparo.shutdown();
    expect(
      servicos.chamadas.some(
        (chamada) =>
          chamada.caminho === '/internal/preparo/fila' &&
          chamada.correlationId === 'CORR-BR13-LOG'
      )
    ).toBe(true);
  });
});
