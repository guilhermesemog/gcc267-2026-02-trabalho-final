/**
 * D7 / ADR-011 + ADR-019 — BFF degradado: uma dependência indisponível (Pagamento
 * ou Preparo) ou uma falha de leitura do read model devolve aviso + dados
 * consolidados, nunca 500. Com URL de serviço configurada, as consultas passam
 * pelo circuit breaker `opossum`; sem URL, mantém-se o fallback em processo.
 */
import {
  criarCircuitoPagamentoHttp,
  obterPerfilHttp,
  timeoutPagamentoMs,
  urlPagamento,
  type CircuitoPagamentoHttp,
} from '../clients/pagamento';
import {
  criarCircuitoPreparoHttp,
  listarFilaHttp,
  timeoutPreparoMs,
  urlPreparo,
  type CircuitoPreparoHttp,
} from '../clients/preparo';
import { pagamentoContext } from '../contexts/pagamento';
import { gerarCorrelationId, log, obterContexto } from '../db/observabilidade';
import { retry, withTimeout, TIMEOUT_PADRAO_MS } from '../db/resiliencia';
import { circuitoPagamento } from '../saga/fazerPedidoSaga';
import { obterMeusPedidos, obterPainelTurno, type PedidoConsulta } from './readModel';

export interface RespostaBff {
  pedidos: PedidoConsulta[];
  degradado: boolean;
  aviso?: string;
}

/**
 * Circuitos próprios do BFF: o estado da agregação não fica refém da SAGA, e os
 * testes podem observar aberto → meio-aberto → fechado sem esperar 30 s.
 */
export const circuitoBffPagamento = criarCircuitoPagamentoHttp();
export const circuitoBffPreparo = criarCircuitoPreparoHttp();

/** Injeção opcional usada pelos testes; em produção valem as instâncias acima. */
export interface CircuitosBff {
  pagamento?: CircuitoPagamentoHttp;
  preparo?: CircuitoPreparoHttp;
}

export function resetCircuitosBff(): void {
  circuitoBffPagamento.reset();
  circuitoBffPreparo.reset();
}

function mensagemDoErro(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Consulta de saúde do Pagamento. Com `PAGAMENTO_URL`, o GET ao perfil é feito
 * pelo cliente HTTP dentro do circuito opossum (timeout e retry explícitos e
 * correlation-id no cabeçalho). Sem URL, conserva a checagem em processo.
 */
async function pagamentoSaudavel(
  usuarioId: string,
  correlationId: string,
  circuito: CircuitoPagamentoHttp
): Promise<boolean> {
  if (!urlPagamento()) {
    try {
      const indisponivel = await withTimeout(
        () => pagamentoContext.isServicoIndisponivel(),
        TIMEOUT_PADRAO_MS,
        'pagamento.isServicoIndisponivel'
      );
      return !indisponivel && circuitoPagamento.estado !== 'open';
    } catch {
      return false;
    }
  }

  try {
    await circuito.executar(() =>
      retry(
        () =>
          withTimeout(
            () => obterPerfilHttp(usuarioId, correlationId),
            timeoutPagamentoMs(),
            'bff.consultarPagamento'
          ),
        { tentativas: 2, atrasoBaseMs: 25 }
      )
    );
    return true;
  } catch (err) {
    log('warn', 'bff.circuito.pagamento', {
      correlationId,
      motivo: mensagemDoErro(err),
      estado: circuito.estado,
    });
    return false;
  }
}

/** Consulta de saúde do Preparo via fila; sem URL não há consulta HTTP (fallback em processo). */
async function preparoSaudavel(
  correlationId: string,
  circuito: CircuitoPreparoHttp
): Promise<boolean> {
  if (!urlPreparo()) return true;

  try {
    await circuito.executar(() =>
      retry(
        () =>
          withTimeout(
            () => listarFilaHttp(correlationId),
            timeoutPreparoMs(),
            'bff.consultarPreparo'
          ),
        { tentativas: 2, atrasoBaseMs: 25 }
      )
    );
    return true;
  } catch (err) {
    log('warn', 'bff.circuito.preparo', {
      correlationId,
      motivo: mensagemDoErro(err),
      estado: circuito.estado,
    });
    return false;
  }
}

function avisoDegradacao(
  pagamentoSaudavel: boolean,
  preparoSaudavel: boolean,
  avisos: string[]
): string {
  if (!pagamentoSaudavel) {
    avisos.unshift(
      'Pagamento temporariamente indisponível: exibindo dados já consolidados. A cobrança pode ser retratada.'
    );
  }
  if (!preparoSaudavel) {
    avisos.unshift(
      'Preparo temporariamente indisponível: exibindo dados já consolidados.'
    );
  }
  return avisos.join(' ');
}

async function consultarReadModel(
  consulta: () => Promise<PedidoConsulta[]>,
  operacao: string,
  avisos: string[]
): Promise<PedidoConsulta[]> {
  try {
    return await retry(
      () => withTimeout(consulta, TIMEOUT_PADRAO_MS, operacao),
      { tentativas: 2, atrasoBaseMs: 25 }
    );
  } catch {
    avisos.push('Read model temporariamente indisponível: exibindo a última visão consolidada.');
    return [];
  }
}

async function responderBff(
  consulta: () => Promise<PedidoConsulta[]>,
  operacao: string,
  identificador: string,
  circuitos: CircuitosBff
): Promise<RespostaBff> {
  const avisos: string[] = [];
  const correlationId = obterContexto()?.correlationId ?? gerarCorrelationId('bff');
  const pagamentoOk = await pagamentoSaudavel(
    identificador,
    correlationId,
    circuitos.pagamento ?? circuitoBffPagamento
  );
  const preparoOk = await preparoSaudavel(
    correlationId,
    circuitos.preparo ?? circuitoBffPreparo
  );
  const pedidos = await consultarReadModel(consulta, operacao, avisos);
  const degradado = !pagamentoOk || !preparoOk || avisos.length > 0;
  if (degradado) {
    const aviso = avisoDegradacao(pagamentoOk, preparoOk, avisos);
    log('warn', 'bff.degradado', { correlationId, aviso, orderId: identificador });
    return { pedidos, degradado, aviso };
  }
  return { pedidos, degradado };
}

export async function obterMeusPedidosBff(
  usuarioId: string,
  circuitos: CircuitosBff = {}
): Promise<RespostaBff> {
  return responderBff(
    () => obterMeusPedidos(usuarioId),
    'bff.obterMeusPedidos',
    usuarioId,
    circuitos
  );
}

export async function obterPainelTurnoBff(
  turnoId: string,
  circuitos: CircuitosBff = {}
): Promise<RespostaBff> {
  return responderBff(
    () => obterPainelTurno(turnoId),
    'bff.obterPainelTurno',
    turnoId,
    circuitos
  );
}
