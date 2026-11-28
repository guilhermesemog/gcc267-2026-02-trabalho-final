/**
 * D7 / ADR-011 — BFF degradado: uma dependência indisponível (Pagamento) ou uma
 * falha de leitura do read model devolve aviso + dados consolidados, nunca 500.
 */
import { log } from '../db/observabilidade';
import { retry, withTimeout, TIMEOUT_PADRAO_MS } from '../db/resiliencia';
import { pagamentoContext } from '../contexts/pagamento';
import { circuitoPagamento } from '../saga/fazerPedidoSaga';
import { obterMeusPedidos, obterPainelTurno, type PedidoConsulta } from './readModel';

export interface RespostaBff {
  pedidos: PedidoConsulta[];
  degradado: boolean;
  aviso?: string;
}

async function pagamentoSaudavel(): Promise<boolean> {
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

function avisoDegradacao(saudavel: boolean, avisos: string[]): string {
  if (!saudavel) {
    avisos.unshift(
      'Pagamento temporariamente indisponível: exibindo dados já consolidados. A cobrança pode ser retratada.'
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

export async function obterMeusPedidosBff(usuarioId: string): Promise<RespostaBff> {
  const avisos: string[] = [];
  const saudavel = await pagamentoSaudavel();
  const pedidos = await consultarReadModel(
    () => obterMeusPedidos(usuarioId),
    'bff.obterMeusPedidos',
    avisos
  );
  const degradado = !saudavel || avisos.length > 0;
  if (degradado) {
    const aviso = avisoDegradacao(saudavel, avisos);
    log('warn', 'bff.degradado', { aviso, orderId: usuarioId });
    return { pedidos, degradado, aviso };
  }
  return { pedidos, degradado };
}

export async function obterPainelTurnoBff(turnoId: string): Promise<RespostaBff> {
  const avisos: string[] = [];
  const saudavel = await pagamentoSaudavel();
  const pedidos = await consultarReadModel(
    () => obterPainelTurno(turnoId),
    'bff.obterPainelTurno',
    avisos
  );
  const degradado = !saudavel || avisos.length > 0;
  if (degradado) {
    const aviso = avisoDegradacao(saudavel, avisos);
    log('warn', 'bff.degradado', { aviso, orderId: turnoId });
    return { pedidos, degradado, aviso };
  }
  return { pedidos, degradado };
}
