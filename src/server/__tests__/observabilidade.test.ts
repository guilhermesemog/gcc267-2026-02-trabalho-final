import express from 'express';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  executarComContexto,
  finalizarSpan,
  flushSpans,
  iniciarSpan,
  log,
  middlewareObservabilidade,
} from '../db/observabilidade';

// D7/ADR-011 — logs JSON padronizados e spans OTLP/HTTP escritos antes da implementação.

interface LinhaLog {
  service: string;
  level: string;
  correlationId: string | null;
  orderId: string | null;
  mensagem: string;
  [chave: string]: unknown;
}

interface SpyLike {
  mock: { calls: unknown[][] };
  mockRestore: () => void;
}

const linhas = (spy: SpyLike) =>
  spy.mock.calls.map((chamada) => JSON.parse(String(chamada[0])) as LinhaLog);

describe('logs estruturados', () => {
  let servidor: Server | undefined;
  let spy: SpyLike;

  beforeEach(() => {
    spy = vi.spyOn(console, 'log').mockImplementation(() => undefined) as unknown as SpyLike;
    vi.stubEnv('TRACING_ENABLED', 'false');
  });

  afterEach(async () => {
    spy.mockRestore();
    vi.unstubAllEnvs();
    if (servidor) {
      await new Promise<void>((resolve) => servidor!.close(() => resolve()));
      servidor = undefined;
    }
  });

  it('toda requisição e evento new emitem JSON com service/level/correlationId/orderId', async () => {
    const app = express();
    app.use(express.json());
    app.use(middlewareObservabilidade());
    app.post('/ping/:id', (_req, res) => {
      log('info', 'evento.dominio', { eventType: 'PedidoCriado' });
      res.json({ ok: true });
    });

    const porta = await new Promise<number>((resolve) => {
      servidor = app.listen(0, '127.0.0.1', () => {
        resolve((servidor!.address() as { port: number }).port);
      });
    });

    const resposta = await fetch(`http://127.0.0.1:${porta}/ping/pedido-42`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-correlation-id': 'CORR-42' },
      body: JSON.stringify({ orderId: 'pedido-42' }),
    });
    expect(resposta.ok).toBe(true);
    const correlationId = resposta.headers.get('x-correlation-id');
    expect(correlationId).toBe('CORR-42');

    const registros = linhas(spy);
    expect(registros.length).toBeGreaterThanOrEqual(2);
    for (const registro of registros) {
      expect(registro).toMatchObject({
        service: 'ru-digital',
        correlationId: 'CORR-42',
      });
      expect(['info', 'warn', 'error']).toContain(registro.level);
      expect(Object.prototype.hasOwnProperty.call(registro, 'orderId')).toBe(true);
    }
    expect(registros.some((r) => r.mensagem === 'evento.dominio' && r.orderId === 'pedido-42')).toBe(
      true
    );
    expect(registros.some((r) => r.mensagem === 'http.request')).toBe(true);
  });

  it('eventos fora de uma requisição usam o correlationId da SAGA', () => {
    executarComContexto({ correlationId: 'SAGA-9999' }, () => {
      log('warn', 'saga.etapa', { orderId: 'RU-9999' });
    });
    const [registro] = linhas(spy);
    expect(registro).toMatchObject({
      service: 'ru-digital',
      level: 'warn',
      correlationId: 'SAGA-9999',
      orderId: 'RU-9999',
      mensagem: 'saga.etapa',
    });
  });
});

describe('rastreio OTLP/HTTP sem SDK', () => {
  let fetchSpy: SpyLike;

  beforeEach(() => {
    vi.stubEnv('TRACING_ENABLED', 'true');
    vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://jaeger.test:4318');
    fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 })) as unknown as SpyLike;
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it('envia span com traceId, correlation.id e order.id ao coletor', async () => {
    await executarComContexto(
      { correlationId: 'SAGA-7777', orderId: 'RU-7777', traceId: 'a'.repeat(32) },
      async () => {
        const span = iniciarSpan('saga.fazer-pedido');
        await Promise.resolve();
        await finalizarSpan(span);
      }
    );
    await flushSpans();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://jaeger.test:4318/v1/traces');
    const payload = JSON.parse(String(init.body)) as {
      resourceSpans: Array<{
        resource: { attributes: Array<{ key: string; value: { stringValue: string } }> };
        scopeSpans: Array<{
          spans: Array<{
            name: string;
            traceId: string;
            spanId: string;
            parentSpanId?: string;
            attributes: Array<{ key: string; value: { stringValue: string } }>;
          }>;
        }>;
      }>;
    };
    const recurso = payload.resourceSpans[0];
    expect(recurso.resource.attributes).toContainEqual({
      key: 'service.name',
      value: { stringValue: 'ru-digital' },
    });
    const span = recurso.scopeSpans[0].spans[0];
    expect(span.name).toBe('saga.fazer-pedido');
    expect(span.traceId).toBe('a'.repeat(32));
    expect(span.attributes).toContainEqual({
      key: 'correlation.id',
      value: { stringValue: 'SAGA-7777' },
    });
    expect(span.attributes).toContainEqual({
      key: 'order.id',
      value: { stringValue: 'RU-7777' },
    });
  });

  it('sem TRACING_ENABLED não faz requisição ao coletor', async () => {
    vi.stubEnv('TRACING_ENABLED', 'false');
    await executarComContexto({ correlationId: 'SAGA-1' }, async () => {
      await finalizarSpan(iniciarSpan('saga.sem-trace'));
    });
    await flushSpans();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
