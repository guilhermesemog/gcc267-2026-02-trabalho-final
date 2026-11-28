import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { executarComContexto, flushSpans } from '../db/observabilidade';
import { circuitoPagamento, executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

// D7 — um trace cobre a SAGA completa e vai ao Jaeger por OTLP/HTTP manual.

interface SpanOtlpTeste {
  name: string;
  traceId: string;
  attributes: Array<{ key: string; value: { stringValue: string } }>;
}

const spansEnviados = (fetchSpy: {
  mock: { calls: unknown[][] };
}): SpanOtlpTeste[] =>
  fetchSpy.mock.calls.flatMap((chamada) => {
    const init = chamada[1] as RequestInit;
    try {
      const payload = JSON.parse(String(init.body)) as {
        resourceSpans: Array<{
          scopeSpans: Array<{ spans: SpanOtlpTeste[] }>;
        }>;
      };
      return payload.resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans));
    } catch {
      return [];
    }
  });

beforeEach(() => {
  vi.stubEnv('TRACING_ENABLED', 'true');
  vi.stubEnv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://jaeger.test:4318');
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await flushSpans();
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
  circuitoPagamento.reset();
});

describe('rastreio ponta a ponta da SAGA', () => {
  it('envia span da SAGA com o correlationId e o traceId da requisição', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const usuarioId = `trace-teste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await pagamentoContext.criarCarteiraUsuario({
      id: usuarioId,
      nome: 'Teste trace',
      vinculo: 'Teste',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(usuarioId, 100);

    const traceId = 'c'.repeat(32);
    let resultado: Awaited<ReturnType<typeof executarFazerPedidoSaga>>;
    await executarComContexto({ correlationId: 'CORR-TRACE', traceId }, async () => {
      resultado = await executarFazerPedidoSaga({
        usuarioId,
        itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      });
    });
    await flushSpans();

    expect(resultado!.ok).toBe(true);
    if (!resultado!.ok) return;
    const spans = spansEnviados(fetchSpy);
    expect(spans.some((span) => span.name === 'saga.fazer-pedido')).toBe(true);
    const sagaSpan = spans.find((span) => span.name === 'saga.fazer-pedido')!;
    expect(sagaSpan.traceId).toBe(traceId);
    expect(sagaSpan.attributes).toContainEqual({
      key: 'correlation.id',
      value: { stringValue: resultado!.execucao.correlationId },
    });
    expect(spans.some((span) => span.name === 'pagamento.cobrarPedido')).toBe(true);
  });
});
