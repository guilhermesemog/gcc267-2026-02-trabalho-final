/**
 * BR-12/ADR-018 + ADR-019 — cliente HTTP do Núcleo/BFF para o serviço Preparo.
 *
 * Este módulo é o único ponto que conhece `PREPARO_URL`: sem ela, a SAGA e o alias
 * `/cozinha/fila` continuam usando o contexto local (ponte transitória ADR-018).
 * Com a URL, reserva, liberação, confirmação, fila e enfileiramento passam pela API
 * do serviço, protegidos por circuitos `opossum`. A chave `pedidoId` e o cabeçalho
 * `X-Correlation-Id` são preservados em todas as chamadas; nenhuma regra de domínio
 * é reescrita aqui.
 */
import Opossum, {
  type CircuitBreaker as OpossumCircuitBreaker,
  type OpossumStats,
} from 'opossum';
import type {
  ItemComanda,
  ItemPreparo,
  Reserva,
  ResultadoReserva,
} from '../../types/ru';
import {
  CircuitOpenError,
  ErroTransiente,
  TIMEOUT_PADRAO_MS,
  type EstadoCircuito,
  type MetricasCircuito,
} from '../db/resiliencia';
import { obterContexto } from '../db/observabilidade';
import type { OpcoesCircuitoHttp } from './pagamento';

export interface EntradaReservaHttp {
  pedidoId: string;
  turnoId?: string;
  correlationId: string;
}

export interface EntradaEnfileirarHttp {
  codigoPedido: string;
  comandaId: string;
  usuarioId: string;
  usuarioNome: string;
  itens: ItemComanda[];
  observacao?: string;
  codigoRetirada?: string;
  correlationId: string;
}

/** URL lida a cada chamada: testes e Compose podem alternar entre HTTP e fallback. */
export function urlPreparo(): string | null {
  const valor = process.env.PREPARO_URL?.trim();
  return valor ? valor.replace(/\/+$/, '') : null;
}

/** Timeout explícito da chamada HTTP (ADR-019), com o mesmo padrão do ADR-011. */
export function timeoutPreparoMs(): number {
  const valor = Number(process.env.PREPARO_TIMEOUT_MS);
  return Number.isFinite(valor) && valor > 0 ? valor : TIMEOUT_PADRAO_MS;
}

function correlacao(input: { correlationId?: string } | undefined): string {
  return input?.correlationId || obterContexto()?.correlationId || 'br12-sem-correlacao';
}

function mensagemDoErro(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function buscarJson<T>(
  caminho: string,
  iniciativa: { method: 'GET' | 'POST'; correlationId: string; corpo?: unknown }
): Promise<{ status: number; corpo: T | null }> {
  const base = urlPreparo();
  if (!base) throw new ErroTransiente('PREPARO_URL não configurada para o cliente HTTP.');
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), timeoutPreparoMs());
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
        throw new ErroTransiente('Resposta JSON inválida do serviço Preparo.');
      }
    }
    return { status: resposta.status, corpo };
  } catch (err) {
    if (err instanceof ErroTransiente) throw err;
    throw new ErroTransiente(
      `Falha de comunicação com o Preparo (${iniciativa.correlationId}): ${mensagemDoErro(err)}`
    );
  } finally {
    clearTimeout(temporizador);
  }
}

function comoReserva(corpo: unknown): Reserva | undefined {
  const valor = corpo as Partial<Reserva> | null;
  if (!valor || typeof valor !== 'object' || typeof valor.id !== 'string') return undefined;
  return valor as Reserva;
}

export async function reservarPorcaoHttp(input: EntradaReservaHttp): Promise<ResultadoReserva> {
  const resposta = await buscarJson<unknown>('/internal/preparo/reservar', {
    method: 'POST',
    correlationId: correlacao(input),
    corpo: input,
  });
  if (resposta.status !== 200 || !resposta.corpo || typeof resposta.corpo !== 'object') {
    throw new ErroTransiente(`Preparo recusou a reserva com HTTP ${resposta.status}.`);
  }
  const valor = resposta.corpo as Partial<ResultadoReserva>;
  if (valor.ok === true) {
    const reserva = comoReserva(valor.reserva);
    if (!reserva) throw new ErroTransiente('Resposta de reserva inválida do serviço Preparo.');
    return { ok: true, reserva };
  }
  if (
    valor.ok === false &&
    (valor.codigoErro === 'SEM_VAGAS' || valor.codigoErro === 'TURNO_NAO_ENCONTRADO') &&
    typeof valor.motivo === 'string'
  ) {
    return valor as Extract<ResultadoReserva, { ok: false }>;
  }
  throw new ErroTransiente('Resposta de reserva inválida do serviço Preparo.');
}

export async function liberarReservaHttp(
  pedidoId: string,
  correlationId?: string
): Promise<boolean> {
  const resposta = await buscarJson<{ liberada?: unknown }>('/internal/preparo/liberar', {
    method: 'POST',
    correlationId: correlacao({ correlationId }),
    corpo: { pedidoId, correlationId: correlacao({ correlationId }) },
  });
  if (resposta.status !== 200 || typeof resposta.corpo?.liberada !== 'boolean') {
    throw new ErroTransiente(`Preparo recusou a liberação com HTTP ${resposta.status}.`);
  }
  return resposta.corpo.liberada;
}

export async function confirmarReservaHttp(
  pedidoId: string,
  correlationId?: string
): Promise<boolean> {
  const resposta = await buscarJson<{ confirmada?: unknown }>('/internal/preparo/confirmar', {
    method: 'POST',
    correlationId: correlacao({ correlationId }),
    corpo: { pedidoId, correlationId: correlacao({ correlationId }) },
  });
  if (resposta.status !== 200 || typeof resposta.corpo?.confirmada !== 'boolean') {
    throw new ErroTransiente(`Preparo recusou a confirmação com HTTP ${resposta.status}.`);
  }
  return resposta.corpo.confirmada;
}

export async function obterReservaHttp(
  pedidoId: string,
  correlationId?: string
): Promise<Reserva | undefined> {
  const resposta = await buscarJson<Reserva>(
    `/internal/preparo/reserva/${encodeURIComponent(pedidoId)}`,
    { method: 'GET', correlationId: correlacao({ correlationId }) }
  );
  if (resposta.status === 404) return undefined;
  const reserva = comoReserva(resposta.corpo);
  if (resposta.status !== 200 || !reserva) {
    throw new ErroTransiente(`Falha ao consultar a reserva no Preparo (HTTP ${resposta.status}).`);
  }
  return reserva;
}

export async function enfileirarPedidoHttp(input: EntradaEnfileirarHttp): Promise<ItemPreparo> {
  const resposta = await buscarJson<ItemPreparo>('/internal/preparo/enfileirar', {
    method: 'POST',
    correlationId: correlacao(input),
    corpo: input,
  });
  if (
    (resposta.status !== 200 && resposta.status !== 201) ||
    typeof resposta.corpo?.id !== 'string'
  ) {
    throw new ErroTransiente(`Preparo recusou o enfileiramento com HTTP ${resposta.status}.`);
  }
  return resposta.corpo;
}

export async function listarFilaHttp(correlationId?: string): Promise<ItemPreparo[]> {
  const resposta = await buscarJson<{ fila?: unknown }>('/internal/preparo/fila', {
    method: 'GET',
    correlationId: correlacao({ correlationId }),
  });
  if (resposta.status !== 200 || !Array.isArray(resposta.corpo?.fila)) {
    throw new ErroTransiente(`Falha ao consultar a fila do Preparo (HTTP ${resposta.status}).`);
  }
  return resposta.corpo.fila as ItemPreparo[];
}

export interface CircuitoPreparoHttp {
  readonly estado: EstadoCircuito;
  readonly metricas: MetricasCircuito;
  /** Estatísticas brutas do opossum — evidência da biblioteca protegendo as chamadas. */
  readonly estatisticasOpossum: OpossumStats;
  executar<T>(operacao: () => Promise<T> | T): Promise<T>;
  reset(): void;
  shutdown(): void;
}

type AcaoCircuito = (operacao: () => Promise<unknown> | unknown) => Promise<unknown>;
type Breaker = OpossumCircuitBreaker<AcaoCircuito>;

const OPCOES_PADRAO: Required<OpcoesCircuitoHttp> = {
  volumeThreshold: 5,
  // `>` é estrito no opossum: 99 abre quando 100% das últimas cinco chamadas falham.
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
export function criarCircuitoPreparoHttp(opcoes: OpcoesCircuitoHttp = {}): CircuitoPreparoHttp {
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
        if (!acaoIniciada) throw new CircuitOpenError('preparo (opossum)');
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

/** Reserva/confirmação/enfileiramento compartilham a proteção da chamada ao serviço. */
export const circuitoPreparoHttp = criarCircuitoPreparoHttp();
/** A compensação tem circuito próprio: liberar a vaga não é bloqueado pela reserva. */
export const circuitoLiberacaoPreparoHttp = criarCircuitoPreparoHttp();
/** Leitura da fila também tem circuito próprio (consulta do BFF/cozinha). */
export const circuitoFilaHttp = criarCircuitoPreparoHttp();

/** Reinicia os três circuitos — usado por testes e pelo reset de health da SAGA. */
export function resetCircuitosPreparo(): void {
  circuitoPreparoHttp.reset();
  circuitoLiberacaoPreparoHttp.reset();
  circuitoFilaHttp.reset();
}
