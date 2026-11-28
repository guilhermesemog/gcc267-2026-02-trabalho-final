/**
 * D7 / ADR-011 — observabilidade leve: logs JSON com correlationId/orderId e spans
 * enviados ao Jaeger por OTLP/HTTP com `fetch`, sem SDK e sem nova dependência.
 * `TRACING_ENABLED` (padrão: false) controla o envio.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const NOME_SERVICO = 'ru-digital';
export type NivelLog = 'info' | 'warn' | 'error';

export interface ContextoObservacao {
  correlationId: string;
  orderId?: string | null;
  traceId: string;
  spanId?: string;
  parentSpanId?: string;
}

const armazenamento = new AsyncLocalStorage<ContextoObservacao>();

const gerarId = (bytes: number) => randomBytes(bytes).toString('hex');

export function gerarCorrelationId(prefixo = 'req'): string {
  return `${prefixo}-${gerarId(6)}`;
}

export function obterContexto(): ContextoObservacao | undefined {
  return armazenamento.getStore();
}

/** Executa `fn` com um contexto de observação; herda traceId/spanId do contexto atual. */
export function executarComContexto<T>(
  entrada: Partial<ContextoObservacao> | string,
  fn: () => T
): T {
  const atual = armazenamento.getStore();
  const sobreposicao = typeof entrada === 'string' ? { correlationId: entrada } : entrada;
  const contexto: ContextoObservacao = {
    correlationId: sobreposicao.correlationId || atual?.correlationId || gerarCorrelationId(),
    orderId: sobreposicao.orderId !== undefined ? sobreposicao.orderId : atual?.orderId,
    traceId: sobreposicao.traceId || atual?.traceId || gerarId(16),
    spanId: sobreposicao.spanId || atual?.spanId,
    parentSpanId: sobreposicao.parentSpanId || atual?.parentSpanId,
  };
  return armazenamento.run(contexto, fn);
}

/** Ajusta o orderId após a comanda ser criada (a SAGA ainda não tem o código no início). */
export function definirOrderId(orderId: string): void {
  const contexto = armazenamento.getStore();
  if (contexto) contexto.orderId = orderId;
}

/** Ajusta o correlationId quando a SAGA gera o seu próprio identificador. */
export function definirCorrelationId(correlationId: string): void {
  const contexto = armazenamento.getStore();
  if (contexto) contexto.correlationId = correlationId;
}

export function log(
  level: NivelLog,
  mensagem: string,
  extra: Record<string, unknown> = {}
): void {
  const contexto = armazenamento.getStore();
  const registro: Record<string, unknown> = {
    service: NOME_SERVICO,
    level,
    correlationId: extra.correlationId ?? contexto?.correlationId ?? null,
    orderId: extra.orderId ?? contexto?.orderId ?? null,
    timestamp: new Date().toISOString(),
    mensagem,
  };
  if (contexto?.traceId) registro.traceId = contexto.traceId;
  if (contexto?.spanId) registro.spanId = contexto.spanId;
  for (const [chave, valor] of Object.entries(extra)) {
    if (chave !== 'correlationId' && chave !== 'orderId') registro[chave] = valor;
  }
  console.log(JSON.stringify(registro));
}

export interface Span {
  nome: string;
  spanId: string;
  traceId: string;
  parentSpanId?: string;
  inicioNs: bigint;
  atributos: Record<string, string>;
}

interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  status: { code: number };
  attributes: Array<{ key: string; value: { stringValue: string } }>;
}

const agoraNs = () => BigInt(Date.now()) * 1_000_000n;

function tracingAtivo(): boolean {
  return process.env.TRACING_ENABLED?.trim().toLowerCase() === 'true';
}

function endpointOtlp(): string {
  return `${(process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || 'http://127.0.0.1:4318').replace(
    /\/$/,
    ''
  )}/v1/traces`;
}

let pendentes: OtlpSpan[] = [];

export function iniciarSpan(nome: string, atributos: Record<string, string> = {}): Span {
  const contexto = armazenamento.getStore();
  const span: Span = {
    nome,
    spanId: gerarId(8),
    traceId: contexto?.traceId ?? gerarId(16),
    parentSpanId: contexto?.spanId,
    inicioNs: agoraNs(),
    atributos: { ...atributos },
  };
  if (contexto) contexto.spanId = span.spanId;
  return span;
}

export async function finalizarSpan(
  span: Span,
  atributos: Record<string, string> = {}
): Promise<void> {
  const contexto = armazenamento.getStore();
  const atributosFinais = { ...span.atributos, ...atributos };
  if (contexto?.correlationId) atributosFinais['correlation.id'] = contexto.correlationId;
  if (contexto?.orderId) atributosFinais['order.id'] = String(contexto.orderId);
  if (contexto) contexto.spanId = span.parentSpanId;

  if (!tracingAtivo()) return;
  pendentes.push({
    traceId: span.traceId,
    spanId: span.spanId,
    ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
    name: span.nome,
    startTimeUnixNano: span.inicioNs.toString(),
    endTimeUnixNano: agoraNs().toString(),
    status: { code: 1 },
    attributes: Object.entries(atributosFinais).map(([key, value]) => ({
      key,
      value: { stringValue: value },
    })),
  });
}

/** Envia o lote ao coletor OTLP/HTTP. Falha de telemetria nunca afeta o negócio. */
export async function flushSpans(): Promise<number> {
  if (pendentes.length === 0 || !tracingAtivo()) {
    pendentes = [];
    return 0;
  }
  const lote = pendentes;
  pendentes = [];
  try {
    await fetch(endpointOtlp(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: 'service.name', value: { stringValue: NOME_SERVICO } },
              ],
            },
            scopeSpans: [{ spans: lote }],
          },
        ],
      }),
    });
  } catch {
    // Observabilidade é best-effort: não derruba requisição nem SAGA.
  }
  return lote.length;
}

function correlationDaRequisicao(req: Request): string {
  const bruto = req.header('x-correlation-id')?.trim();
  return bruto && /^[A-Za-z0-9._:-]{1,128}$/.test(bruto)
    ? bruto
    : gerarCorrelationId();
}

function orderIdDaRequisicao(req: Request): string | null {
  const corpo = req.body as { orderId?: unknown } | undefined;
  const candidatos = [
    corpo?.orderId,
    req.query?.orderId,
    req.header('x-order-id'),
  ];
  for (const candidato of candidatos) {
    if (typeof candidato === 'string' && candidato.trim()) return candidato.trim();
  }
  return null;
}

/** Middleware: cria correlationId, span raiz e log JSON de toda requisição. */
export function middlewareObservabilidade() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const correlationId = correlationDaRequisicao(req);
    const orderId = orderIdDaRequisicao(req);
    res.setHeader('x-correlation-id', correlationId);
    const inicio = Date.now();

    executarComContexto({ correlationId, orderId }, () => {
      const span = iniciarSpan(`http ${req.method} ${(req.originalUrl || '/').split('?')[0]}`, {
        'http.method': req.method,
      });
      res.on('finish', () => {
        const level: NivelLog = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
        log(level, 'http.request', {
          correlationId,
          orderId,
          metodo: req.method,
          rota: (req.originalUrl || '/').split('?')[0],
          status: res.statusCode,
          duracaoMs: Date.now() - inicio,
        });
        void finalizarSpan(span, { 'http.status_code': String(res.statusCode) }).then(() =>
          void flushSpans()
        );
      });
      next();
    });
  };
}

/** Log de evento de domínio com o mesmo correlationId/orderId do envelope. */
export function registrarLogEvento(input: {
  eventType: string;
  correlationId: string;
  aggregateId: string;
  context: string;
}): void {
  log('info', 'evento.dominio', {
    correlationId: input.correlationId,
    orderId: input.aggregateId,
    eventType: input.eventType,
    contexto: input.context,
    aggregateId: input.aggregateId,
  });
}
