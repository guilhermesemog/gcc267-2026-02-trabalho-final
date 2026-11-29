/**
 * BR-11/ADR-018 + ADR-019 — cliente HTTP do Núcleo para o serviço Pagamento.
 *
 * Este módulo é o único ponto que conhece `PAGAMENTO_URL`: sem ela, a SAGA
 * continua usando o contexto local (ponte transitória ADR-018). Com a URL,
 * cobrança, estorno e consulta de perfil passam pela API do serviço, protegidas
 * pelo circuit breaker `opossum`. A chave `paymentAttemptId` e o cabeçalho
 * `X-Correlation-Id` são preservados em todas as chamadas.
 */
import Opossum, {
  type CircuitBreaker as OpossumCircuitBreaker,
  type OpossumStats,
} from 'opossum';
import type { PerfilUsuario, ResultadoCobranca } from '../../types/ru';
import {
  CircuitOpenError,
  ErroTransiente,
  TIMEOUT_PADRAO_MS,
  type EstadoCircuito,
  type MetricasCircuito,
} from '../db/resiliencia';
import { obterContexto } from '../db/observabilidade';

export interface EntradaCobrancaHttp {
  usuarioId: string;
  codigoPedido: string;
  paymentAttemptId: string;
  valor: number;
  correlationId: string;
}

export interface EntradaEstornoHttp extends EntradaCobrancaHttp {
  motivo: string;
}

/** URL lida a cada chamada: os testes e o Compose podem alternar entre HTTP e fallback. */
export function urlPagamento(): string | null {
  const valor = process.env.PAGAMENTO_URL?.trim();
  return valor ? valor.replace(/\/+$/, '') : null;
}

/** Timeout explícito da chamada HTTP (ADR-019), com o mesmo padrão do ADR-011. */
export function timeoutPagamentoMs(): number {
  const valor = Number(process.env.PAGAMENTO_TIMEOUT_MS);
  return Number.isFinite(valor) && valor > 0 ? valor : TIMEOUT_PADRAO_MS;
}

function correlacao(input: { correlationId?: string } | undefined): string {
  return input?.correlationId || obterContexto()?.correlationId || 'br11-sem-correlacao';
}

function mensagemDoErro(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function buscarJson<T>(
  caminho: string,
  iniciativa: { method: 'GET' | 'POST'; correlationId: string; corpo?: unknown }
): Promise<{ status: number; corpo: T | null }> {
  const base = urlPagamento();
  if (!base) throw new ErroTransiente('PAGAMENTO_URL não configurada para o cliente HTTP.');
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), timeoutPagamentoMs());
  temporizador.unref?.();
  try {
    const resposta = await fetch(`${base}${caminho}`, {
      method: iniciativa.method,
      headers: {
        'content-type': 'application/json',
        'x-correlation-id': iniciativa.correlationId,
      },
      ...(iniciativa.corpo !== undefined ? { body: JSON.stringify(iniciativa.corpo) } : {}),
      signal: controlador.signal,
    });
    const texto = await resposta.text();
    let corpo: T | null = null;
    if (texto) {
      try {
        corpo = JSON.parse(texto) as T;
      } catch {
        throw new ErroTransiente('Resposta JSON inválida do serviço Pagamento.');
      }
    }
    return { status: resposta.status, corpo };
  } catch (err) {
    if (err instanceof ErroTransiente) throw err;
    throw new ErroTransiente(
      `Falha de comunicação com o Pagamento (${iniciativa.correlationId}): ${mensagemDoErro(err)}`
    );
  } finally {
    clearTimeout(temporizador);
  }
}

function comoResultadoCobranca(corpo: unknown): ResultadoCobranca {
  const valor = corpo as Partial<ResultadoCobranca> | null;
  if (!valor || typeof valor !== 'object') {
    throw new ErroTransiente('Resposta de cobrança inválida do serviço Pagamento.');
  }
  if (valor.ok === true && typeof valor.saldoApos === 'number') {
    return { ok: true, saldoApos: valor.saldoApos, ...(valor.idempotente !== undefined ? { idempotente: valor.idempotente } : {}) };
  }
  if (valor.ok === false && typeof valor.codigoErro === 'string' && typeof valor.motivo === 'string') {
    const resultado = valor as Extract<ResultadoCobranca, { ok: false }>;
    return {
      ok: false,
      codigoErro: resultado.codigoErro,
      motivo: resultado.motivo,
      ...(valor.idempotente !== undefined ? { idempotente: valor.idempotente } : {}),
    };
  }
  throw new ErroTransiente('Resposta de cobrança inválida do serviço Pagamento.');
}

export async function cobrarPedidoHttp(input: EntradaCobrancaHttp): Promise<ResultadoCobranca> {
  const resposta = await buscarJson<unknown>('/internal/pagamento/cobrar', {
    method: 'POST',
    correlationId: correlacao(input),
    corpo: input,
  });
  if (!resposta.corpo || resposta.status !== 200) {
    throw new ErroTransiente(`Pagamento recusou a cobrança com HTTP ${resposta.status}.`);
  }
  return comoResultadoCobranca(resposta.corpo);
}

export async function estornarCobrancaHttp(input: EntradaEstornoHttp): Promise<number> {
  const resposta = await buscarJson<{ saldo?: unknown }>('/internal/pagamento/estornar', {
    method: 'POST',
    correlationId: correlacao(input),
    corpo: input,
  });
  const saldo = resposta.corpo?.saldo;
  if (resposta.status !== 200 || typeof saldo !== 'number') {
    throw new ErroTransiente(`Pagamento recusou o estorno com HTTP ${resposta.status}.`);
  }
  return saldo;
}

export async function obterPerfilHttp(
  usuarioId: string,
  correlationId = correlacao(undefined)
): Promise<PerfilUsuario | undefined> {
  const resposta = await buscarJson<PerfilUsuario>(
    `/internal/pagamento/perfil/${encodeURIComponent(usuarioId)}`,
    { method: 'GET', correlationId }
  );
  if (resposta.status === 404) return undefined;
  if (resposta.status !== 200 || !resposta.corpo?.id) {
    throw new ErroTransiente(`Falha ao consultar o perfil no Pagamento (HTTP ${resposta.status}).`);
  }
  return resposta.corpo;
}

export interface OpcoesCircuitoHttp {
  volumeThreshold?: number;
  errorThresholdPercentage?: number;
  resetTimeout?: number;
  rollingCountTimeout?: number;
  rollingCountBuckets?: number;
  timeout?: number;
}

export interface CircuitoPagamentoHttp {
  readonly estado: EstadoCircuito;
  readonly metricas: MetricasCircuito;
  /** Estatísticas brutas do opossum — evidência de que a biblioteca está protegendo as chamadas. */
  readonly estatisticasOpossum: OpossumStats;
  executar<T>(operacao: () => Promise<T> | T): Promise<T>;
  reset(): void;
  shutdown(): void;
}

type AcaoCircuito = (operacao: () => Promise<unknown> | unknown) => Promise<unknown>;
type Breaker = OpossumCircuitBreaker<AcaoCircuito>;

const OPCOES_PADRAO: Required<OpcoesCircuitoHttp> = {
  volumeThreshold: 5,
  // `>` é estrito no opossum: 99 abre quando 100% das últimas 5 chamadas falham.
  errorThresholdPercentage: 99,
  resetTimeout: 30_000,
  rollingCountTimeout: 10_000,
  rollingCountBuckets: 10,
  timeout: TIMEOUT_PADRAO_MS,
};

function estadoDo(breaker: Breaker): EstadoCircuito {
  if (breaker.opened) return 'open';
  if (breaker.halfOpen) return 'half-open';
  return 'closed';
}

/** Adapter com a mesma API do circuito interno, mas usando opossum por baixo. */
export function criarCircuitoPagamentoHttp(opcoes: OpcoesCircuitoHttp = {}): CircuitoPagamentoHttp {
  const config = { ...OPCOES_PADRAO, ...opcoes };
  const novoBreaker = () =>
    new Opossum((operacao: () => Promise<unknown> | unknown) => Promise.resolve().then(operacao), config) as Breaker;
  let breaker = novoBreaker();

  return {
    get estado() {
      return estadoDo(breaker);
    },
    get metricas(): MetricasCircuito {
      return {
        falhasConsecutivas: breaker.stats.failures,
        aberturas: breaker.opened ? 1 : 0,
        chamadas: breaker.stats.fires,
        chamadasSuprimidas: breaker.stats.rejects,
        sucessos: breaker.stats.successes,
      };
    },
    get estatisticasOpossum() {
      return breaker.stats;
    },
    async executar<T>(operacao: () => Promise<T> | T): Promise<T> {
      let acaoIniciada = false;
      try {
        const resultado = await breaker.fire(() => {
          acaoIniciada = true;
          return operacao();
        });
        return resultado as T;
      } catch (err) {
        // `Breaker is open` do opossum é mapeado para o erro da SAGA (estado AGUARDANDO).
        if (!acaoIniciada) throw new CircuitOpenError('pagamento (opossum)');
        throw err;
      }
    },
    reset() {
      breaker.shutdown();
      breaker = novoBreaker();
    },
    shutdown() {
      breaker.shutdown();
    },
  };
}

/** Instância compartilhada com a SAGA, health e BFF (via `circuitoPagamento`). */
export const circuitoPagamentoHttp = criarCircuitoPagamentoHttp();
/** Estorno tem circuito próprio: a compensação não é bloqueada pelo circuito da cobrança. */
export const circuitoEstornoHttp = criarCircuitoPagamentoHttp();
