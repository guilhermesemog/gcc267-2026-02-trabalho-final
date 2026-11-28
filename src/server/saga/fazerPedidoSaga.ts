import { Pool } from 'pg';
import {
  Comanda,
  DadosSagaPedido,
  EstadoSagaPedido,
  EtapaSaga,
  ExecucaoSaga,
  ItemPreparo,
  Reserva,
  ResultadoCobranca,
  ResultadoReserva,
} from '../../types/ru';
import {
  circuitoEstornoHttp,
  circuitoPagamentoHttp,
  cobrarPedidoHttp,
  estornarCobrancaHttp,
  obterPerfilHttp,
  urlPagamento,
} from '../clients/pagamento';
import {
  circuitoFilaHttp,
  circuitoLiberacaoPreparoHttp,
  circuitoPreparoHttp,
  confirmarReservaHttp,
  enfileirarPedidoHttp,
  liberarReservaHttp,
  listarFilaHttp,
  obterReservaHttp,
  reservarPorcaoHttp,
  resetCircuitosPreparo,
  urlPreparo,
} from '../clients/preparo';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import {
  definirCorrelationId,
  definirOrderId,
  executarComContexto,
  finalizarSpan,
  flushSpans,
  iniciarSpan,
  log,
  obterContexto,
} from '../db/observabilidade';
import { getContextPool, waitForPoolReady } from '../db/pools';
import {
  CircuitBreaker,
  CircuitOpenError,
  ErroTransiente,
  retry,
  withTimeout,
  TIMEOUT_PADRAO_MS,
  type EstadoCircuito,
} from '../db/resiliencia';
import { EventoInput, publicarEvento } from '../readmodel/readModel';
import {
  gravarSagaPedido,
  initSagaPedidoStore,
  listarSagasPendentes,
  obterSagaPedido,
} from './sagaPedidoStore';

/**
 * D7/ADR-011 + ADR-019: circuit breaker do Pagamento compartilhado com /health/ready
 * e com o BFF. Sem `PAGAMENTO_URL` usa o módulo interno; com a URL, delega ao
 * circuito `opossum` que protege as chamadas HTTP (os dois expõem a mesma API).
 */
class CircuitoPagamento {
  private readonly local = new CircuitBreaker({ nome: 'pagamento' });

  get estado(): EstadoCircuito {
    return urlPagamento() ? circuitoPagamentoHttp.estado : this.local.estado;
  }

  get metricas() {
    return urlPagamento() ? circuitoPagamentoHttp.metricas : this.local.metricas;
  }

  reset(): void {
    this.local.reset();
    circuitoPagamentoHttp.reset();
    circuitoEstornoHttp.reset();
    resetCircuitosPreparo();
  }

  executar<T>(operacao: () => Promise<T> | T): Promise<T> {
    return urlPagamento()
      ? circuitoPagamentoHttp.executar(operacao)
      : this.local.executar(operacao);
  }
}

export const circuitoPagamento = new CircuitoPagamento();

/** ADR-013: limite de retomadas por execução e ID determinístico dos eventos da SAGA. */
export const MAX_RETOMADAS = 3;

export function eventoIdSaga(correlationId: string, tipo: string): string {
  return `${correlationId}:${tipo}`;
}

type CobrancaComResiliencia = ResultadoCobranca & { circuitoAberto?: boolean };

/**
 * Cobrança com timeout + retry somente em falha transitória e circuit breaker.
 * O `paymentAttemptId` é estável por execução da SAGA: a chave de idempotência
 * do Pagamento garante que nenhuma tentativa duplique o débito.
 */
async function cobrarComResiliencia(input: {
  usuarioId: string;
  codigoPedido: string;
  paymentAttemptId: string;
  valor: number;
  correlationId: string;
}): Promise<CobrancaComResiliencia> {
  const span = iniciarSpan('pagamento.cobrarPedido');
  definirOrderId(input.codigoPedido);
  try {
    return await circuitoPagamento.executar(() =>
      retry(
        () =>
          withTimeout(
            () => (urlPagamento() ? cobrarPedidoHttp(input) : pagamentoContext.cobrarPedido(input)),
            TIMEOUT_PADRAO_MS,
            'pagamento.cobrarPedido'
          ).then((resultado) => {
            if (!resultado.ok && resultado.codigoErro === 'SERVICO_INDISPONIVEL') {
              throw new ErroTransiente(resultado.motivo || 'Pagamento indisponível.');
            }
            return resultado;
          }),
        { tentativas: 3, atrasoBaseMs: 50 }
      )
    );
  } catch (err) {
    const motivo = err instanceof Error ? err.message : 'Pagamento indisponível.';
    const circuitoAberto = err instanceof CircuitOpenError;
    log('warn', 'pagamento.circuito', { motivo, circuitoAberto });
    return { ok: false, codigoErro: 'SERVICO_INDISPONIVEL', motivo, circuitoAberto };
  } finally {
    await finalizarSpan(span);
  }
}

/**
 * Estorno com as mesmas chaves de idempotência da cobrança. No modo HTTP usa um
 * circuito próprio para que a compensação não seja suprimida pelo circuito da
 * cobrança; por padrão permanece em processo (ADR-018).
 */
async function estornarComResiliencia(input: {
  usuarioId: string;
  codigoPedido: string;
  paymentAttemptId: string;
  valor: number;
  correlationId: string;
  motivo: string;
}): Promise<number> {
  const acao = () =>
    urlPagamento() ? estornarCobrancaHttp(input) : pagamentoContext.estornarCobranca(input);
  if (!urlPagamento()) return acao();
  return circuitoEstornoHttp.executar(() =>
    retry(
      () => withTimeout(acao, TIMEOUT_PADRAO_MS, 'pagamento.estornarCobranca'),
      { tentativas: 3, atrasoBaseMs: 50 }
    )
  );
}

type EntradaReserva = Parameters<typeof preparoContext.reservarPorcao>[0];
type EntradaEnfileirar = Parameters<typeof preparoContext.enfileirarPedido>[0];
type ResultadoReservaSaga =
  | ResultadoReserva
  | { ok: false; codigoErro: 'SERVICO_INDISPONIVEL'; motivo: string };

/**
 * ADR-018/ADR-019: passos do Preparo permanecem em processo sem `PREPARO_URL`.
 * Com a URL, usam a API do serviço protegida por opossum, timeout explícito e retry
 * apenas nas operações idempotentes (reserva/liberação/confirmação por `pedidoId`).
 */
async function reservarPorcaoComResiliencia(input: EntradaReserva): Promise<ResultadoReservaSaga> {
  if (!urlPreparo()) return preparoContext.reservarPorcao(input);
  return circuitoPreparoHttp.executar(() =>
    retry(
      () => withTimeout(() => reservarPorcaoHttp(input), TIMEOUT_PADRAO_MS, 'preparo.reservarPorcao'),
      { tentativas: 3, atrasoBaseMs: 50 }
    )
  );
}

/** Compensação: nunca lança exceção — a liberação local também apenas devolve `false`. */
async function liberarReservaComResiliencia(
  pedidoId: string,
  correlationId: string
): Promise<boolean> {
  if (!urlPreparo()) return preparoContext.liberarReserva(pedidoId);
  try {
    return await circuitoLiberacaoPreparoHttp.executar(() =>
      retry(
        () =>
          withTimeout(
            () => liberarReservaHttp(pedidoId, correlationId),
            TIMEOUT_PADRAO_MS,
            'preparo.liberarReserva'
          ),
        { tentativas: 3, atrasoBaseMs: 50 }
      )
    );
  } catch (err) {
    log('warn', 'preparo.liberacao', {
      pedidoId,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function confirmarReservaComResiliencia(
  pedidoId: string,
  correlationId: string
): Promise<boolean> {
  if (!urlPreparo()) return preparoContext.confirmarReserva(pedidoId);
  return circuitoPreparoHttp.executar(() =>
    retry(
      () =>
        withTimeout(
          () => confirmarReservaHttp(pedidoId, correlationId),
          TIMEOUT_PADRAO_MS,
          'preparo.confirmarReserva'
        ),
      { tentativas: 3, atrasoBaseMs: 50 }
    )
  );
}

/** Enfileirar não tem chave única na fila: sem retry para não duplicar a entrada. */
async function enfileirarPedidoComResiliencia(input: EntradaEnfileirar): Promise<ItemPreparo> {
  if (!urlPreparo()) return preparoContext.enfileirarPedido(input);
  return circuitoPreparoHttp.executar(() =>
    withTimeout(() => enfileirarPedidoHttp(input), TIMEOUT_PADRAO_MS, 'preparo.enfileirarPedido')
  );
}

async function listarFilaComResiliencia(correlationId?: string): Promise<ItemPreparo[]> {
  if (!urlPreparo()) return preparoContext.listarFila();
  return circuitoFilaHttp.executar(() =>
    withTimeout(() => listarFilaHttp(correlationId), TIMEOUT_PADRAO_MS, 'preparo.listarFila')
  );
}

async function obterReservaComResiliencia(
  pedidoId: string,
  correlationId?: string
): Promise<Reserva | undefined> {
  return urlPreparo()
    ? obterReservaHttp(pedidoId, correlationId)
    : preparoContext.obterReserva(pedidoId);
}

/** Span raiz da SAGA: o traceId vem do middleware HTTP quando executada via API. */
export async function executarFazerPedidoSaga(input: {
  usuarioId: string;
  itens: Array<{ refeicaoId: string; quantidade: number }>;
  observacao?: string;
  turnoId?: string;
}) {
  const contextoAtual = obterContexto();
  return executarComContexto(
    {
      correlationId: contextoAtual?.correlationId || 'SAGA-PENDENTE',
      orderId: contextoAtual?.orderId,
    },
    async () => {
      const span = iniciarSpan('saga.fazer-pedido');
      try {
        return await executarFazerPedidoSagaInterno(input);
      } finally {
        await finalizarSpan(span);
        void flushSpans();
      }
    }
  );
}

const seedExecucoes: ExecucaoSaga[] = [
  {
    correlationId: 'SAGA-0103',
    usuarioId: 'servidor-01',
    usuarioNome: 'Marcos Vinícius',
    comandaId: 'cmd-103',
    codigoPedido: 'RU-0103',
    valorTotal: 16.0,
    statusFinal: 'CONCLUIDA',
    etapas: [
      {
        ordem: 1,
        contexto: 'Pedido',
        acao: 'Registrar comanda RU-0103 (PENDENTE)',
        status: 'SUCESSO',
        detalhe: '2 itens · total R$ 16,00',
        timestamp: new Date(Date.now() - 3 * 60000).toISOString(),
      },
      {
        ordem: 2,
        contexto: 'Pagamento',
        acao: 'Debitar R$ 16,00 da carteira digital',
        status: 'SUCESSO',
        detalhe: 'Saldo restante: R$ 6,00',
        timestamp: new Date(Date.now() - 3 * 60000 + 80).toISOString(),
      },
      {
        ordem: 3,
        contexto: 'Preparo',
        acao: 'Confirmar comanda e enviar para fila da cozinha',
        status: 'SUCESSO',
        detalhe: 'Status inicial: recebido',
        timestamp: new Date(Date.now() - 3 * 60000 + 140).toISOString(),
      },
    ],
    criadoEm: new Date(Date.now() - 3 * 60000).toISOString(),
  },
  {
    correlationId: 'SAGA-0102',
    usuarioId: 'aluno-01',
    usuarioNome: 'Ana Clara Mendes',
    comandaId: 'cmd-102',
    codigoPedido: 'RU-0102',
    valorTotal: 11.5,
    statusFinal: 'CONCLUIDA',
    etapas: [
      {
        ordem: 1,
        contexto: 'Pedido',
        acao: 'Registrar comanda RU-0102 (PENDENTE)',
        status: 'SUCESSO',
        detalhe: '1 item · total R$ 11,50',
        timestamp: new Date(Date.now() - 9 * 60000).toISOString(),
      },
      {
        ordem: 2,
        contexto: 'Pagamento',
        acao: 'Debitar R$ 11,50 da carteira digital',
        status: 'SUCESSO',
        detalhe: 'Saldo restante: R$ 18,50',
        timestamp: new Date(Date.now() - 9 * 60000 + 65).toISOString(),
      },
      {
        ordem: 3,
        contexto: 'Preparo',
        acao: 'Confirmar comanda e enviar para fila da cozinha',
        status: 'SUCESSO',
        detalhe: 'Status inicial: recebido',
        timestamp: new Date(Date.now() - 9 * 60000 + 120).toISOString(),
      },
    ],
    criadoEm: new Date(Date.now() - 9 * 60000).toISOString(),
  },
];

const execucoesSagaStore: ExecucaoSaga[] = [...seedExecucoes];
let sagaSeq = 104;

interface SagaRow {
  correlation_id: string;
  usuario_id: string;
  usuario_nome: string;
  comanda_id: string;
  codigo_pedido: string;
  valor_total: number;
  status_final: 'CONCLUIDA' | 'COMPENSADA';
  motivo_falha: string | null;
  criado_em: Date | string;
}

interface SagaEtapaRow {
  correlation_id: string;
  ordem: number;
  contexto: 'Pedido' | 'Pagamento' | 'Preparo';
  acao: string;
  status: 'SUCESSO' | 'FALHA' | 'COMPENSADO';
  detalhe: string;
  timestamp: Date | string;
}

async function salvarExecucaoNoBanco(pool: Pool, execucao: ExecucaoSaga): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO saga.execucoes (correlation_id, usuario_id, usuario_nome, comanda_id, codigo_pedido, valor_total, status_final, motivo_falha, criado_em)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (correlation_id) DO NOTHING`,
      [
        execucao.correlationId,
        execucao.usuarioId,
        execucao.usuarioNome,
        execucao.comandaId,
        execucao.codigoPedido,
        execucao.valorTotal,
        execucao.statusFinal,
        execucao.motivoFalha ?? null,
        execucao.criadoEm,
      ]
    );
    for (const etapa of execucao.etapas) {
      await client.query(
        `INSERT INTO saga.etapas (correlation_id, ordem, contexto, acao, status, detalhe, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (correlation_id, ordem) DO NOTHING`,
        [
          execucao.correlationId,
          etapa.ordem,
          etapa.contexto,
          etapa.acao,
          etapa.status,
          etapa.detalhe,
          etapa.timestamp,
        ]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function initSagaStore(): Promise<{
  retomarSagasPendentes: typeof retomarSagasPendentes;
}> {
  await initSagaPedidoStore();
  const pool = getContextPool('pedido');
  if (!pool) return { retomarSagasPendentes };

  await waitForPoolReady(pool, 'pedido');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA IF NOT EXISTS saga;`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS saga.execucoes (
        correlation_id TEXT PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        usuario_nome TEXT NOT NULL,
        comanda_id TEXT NOT NULL,
        codigo_pedido TEXT NOT NULL,
        valor_total DOUBLE PRECISION NOT NULL,
        status_final TEXT NOT NULL,
        motivo_falha TEXT,
        criado_em TIMESTAMPTZ NOT NULL
      );
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS saga.etapas (
        correlation_id TEXT NOT NULL REFERENCES saga.execucoes(correlation_id) ON DELETE CASCADE,
        ordem INTEGER NOT NULL,
        contexto TEXT NOT NULL,
        acao TEXT NOT NULL,
        status TEXT NOT NULL,
        detalhe TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (correlation_id, ordem)
      );
    `);
    await client.query(`CREATE SEQUENCE IF NOT EXISTS saga.seq_saga START WITH 104;`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const countRes = await pool.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM saga.execucoes`
  );
  if (countRes.rows[0].total === 0) {
    for (const exec of seedExecucoes) {
      await salvarExecucaoNoBanco(pool, exec);
    }
  }
  return { retomarSagasPendentes };
}

export async function listarExecucoesSaga(): Promise<ExecucaoSaga[]> {
  const pool = getContextPool('pedido');
  if (!pool) {
    return [...execucoesSagaStore].sort(
      (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
    );
  }

  const [execRes, etapasRes] = await Promise.all([
    pool.query<SagaRow>(
      `SELECT correlation_id, usuario_id, usuario_nome, comanda_id, codigo_pedido, valor_total, status_final, motivo_falha, criado_em
       FROM saga.execucoes
       ORDER BY criado_em DESC`
    ),
    pool.query<SagaEtapaRow>(
      `SELECT correlation_id, ordem, contexto, acao, status, detalhe, timestamp
       FROM saga.etapas
       ORDER BY ordem ASC`
    ),
  ]);

  const etapasMap = new Map<string, EtapaSaga[]>();
  for (const r of etapasRes.rows) {
    const arr = etapasMap.get(r.correlation_id) || [];
    arr.push({
      ordem: Number(r.ordem),
      contexto: r.contexto,
      acao: r.acao,
      status: r.status,
      detalhe: r.detalhe,
      timestamp: new Date(r.timestamp).toISOString(),
    });
    etapasMap.set(r.correlation_id, arr);
  }

  return execRes.rows.map((r) => ({
    correlationId: r.correlation_id,
    usuarioId: r.usuario_id,
    usuarioNome: r.usuario_nome,
    comandaId: r.comanda_id,
    codigoPedido: r.codigo_pedido,
    valorTotal: Number(r.valor_total),
    statusFinal: r.status_final,
    motivoFalha: r.motivo_falha || undefined,
    etapas: etapasMap.get(r.correlation_id) || [],
    criadoEm: new Date(r.criado_em).toISOString(),
  }));
}

async function gerarCorrelationId(): Promise<string> {
  const pool = getContextPool('pedido');
  if (!pool) {
    return `SAGA-${String(sagaSeq++).padStart(4, '0')}`;
  }
  const seqRes = await pool.query<{ num: string }>(`SELECT nextval('saga.seq_saga') AS num`);
  return `SAGA-${String(Number(seqRes.rows[0].num)).padStart(4, '0')}`;
}

async function registrarExecucao(execucao: ExecucaoSaga): Promise<void> {
  const pool = getContextPool('pedido');
  if (!pool) {
    const indice = execucoesSagaStore.findIndex(
      (item) => item.correlationId === execucao.correlationId
    );
    if (indice >= 0) execucoesSagaStore[indice] = execucao;
    else execucoesSagaStore.unshift(execucao);
    return;
  }
  // A auditoria acompanha a máquina de estados: um AGUARDANDO vira CONCLUIDA/COMPENSADA na retomada.
  await pool.query(
    `UPDATE saga.execucoes SET status_final = $2, motivo_falha = $3 WHERE correlation_id = $1`,
    [execucao.correlationId, execucao.statusFinal, execucao.motivoFalha ?? null]
  );
  await salvarExecucaoNoBanco(pool, execucao);
}

interface EntradaSaga {
  usuarioId: string;
  itens: Array<{ refeicaoId: string; quantidade: number }>;
  observacao?: string;
  turnoId?: string;
}

interface ContextoSaga {
  dados: DadosSagaPedido;
  etapas: EtapaSaga[];
  tentativas: number;
}

type CodigoErroSaga =
  | 'SEM_VAGAS'
  | 'TURNO_NAO_ENCONTRADO'
  | 'SERVICO_INDISPONIVEL'
  | 'SALDO_INSUFICIENTE'
  | 'ESTORNADO';

const agoraIso = () => new Date().toISOString();
const formatarValor = (valor: number) => valor.toFixed(2).replace('.', ',');

/** Etapas são substituídas pela mesma ordem: a retomada não duplica a auditoria. */
function adicionarEtapa(etapas: EtapaSaga[], etapa: EtapaSaga): void {
  const indice = etapas.findIndex((item) => item.ordem === etapa.ordem);
  if (indice >= 0) etapas[indice] = etapa;
  else etapas.push(etapa);
  etapas.sort((a, b) => a.ordem - b.ordem);
}

/** ID estável por evento/correlação: a outbox e o consumidor garantem efeito único. */
async function publicarEventoSaga(
  input: Omit<EventoInput, 'eventId'>
): Promise<void> {
  await publicarEvento({
    ...input,
    eventId: eventoIdSaga(input.correlationId, input.eventType),
  });
}

/** Checkpoint persistido ANTES de cada chamada a outro contexto (ADR-013). */
async function salvarCheckpoint(
  contexto: ContextoSaga,
  estado: EstadoSagaPedido,
  passoAtual?: string,
  motivo?: string
): Promise<void> {
  const anterior = await obterSagaPedido(contexto.dados.correlationId);
  const agora = agoraIso();
  await gravarSagaPedido({
    pedidoId: contexto.dados.comanda.id,
    correlationId: contexto.dados.correlationId,
    estado,
    passoAtual,
    tentativas: contexto.tentativas,
    payload: {
      dados: contexto.dados,
      etapas: contexto.etapas.map((etapa) => ({ ...etapa })),
    },
    motivo,
    criadoEm: anterior?.criadoEm ?? agora,
    atualizadoEm: agora,
  });
}

async function registrarAuditoria(
  contexto: ContextoSaga,
  statusFinal: ExecucaoSaga['statusFinal'],
  motivo?: string
): Promise<ExecucaoSaga> {
  const execucao: ExecucaoSaga = {
    correlationId: contexto.dados.correlationId,
    usuarioId: contexto.dados.usuarioId,
    usuarioNome: contexto.dados.usuarioNome,
    comandaId: contexto.dados.comanda.id,
    codigoPedido: contexto.dados.comanda.codigo,
    valorTotal: contexto.dados.total,
    statusFinal,
    motivoFalha: motivo,
    etapas: contexto.etapas.map((etapa) => ({ ...etapa })),
    criadoEm: agoraIso(),
  };
  await registrarExecucao(execucao);
  return execucao;
}

/** Compensação idempotente: estorno (opcional), liberação da reserva e cancelamento. */
async function compensar(
  contexto: ContextoSaga,
  motivo: string,
  codigoErro: CodigoErroSaga,
  estornar: boolean
) {
  await salvarCheckpoint(contexto, 'COMPENSANDO', 'compensar', motivo);

  if (estornar) {
    const saldoEstornado = await estornarComResiliencia({
      usuarioId: contexto.dados.usuarioId,
      codigoPedido: contexto.dados.comanda.codigo,
      paymentAttemptId: contexto.dados.correlationId,
      valor: contexto.dados.total,
      correlationId: contexto.dados.correlationId,
      motivo,
    });
    adicionarEtapa(contexto.etapas, {
      ordem: 5,
      contexto: 'Pagamento',
      acao: `Compensação: estornar R$ ${formatarValor(contexto.dados.total)} para a carteira`,
      status: 'COMPENSADO',
      detalhe: `Valor estornado · saldo restaurado para R$ ${formatarValor(saldoEstornado)}`,
      timestamp: agoraIso(),
    });
    await publicarEventoSaga({
      eventType: 'PagamentoEstornado',
      correlationId: contexto.dados.correlationId,
      aggregateId: contexto.dados.comanda.id,
      context: 'Pagamento',
      payload: { motivo },
    });
  }

  await liberarReservaComResiliencia(contexto.dados.comanda.id, contexto.dados.correlationId);
  adicionarEtapa(contexto.etapas, {
    ordem: estornar ? 6 : 4,
    contexto: 'Preparo',
    acao: `Compensação: liberar reserva ${contexto.dados.reserva?.id ?? contexto.dados.comanda.id}`,
    status: 'COMPENSADO',
    detalhe: 'Porção devolvida ao turno após a falha na SAGA.',
    timestamp: agoraIso(),
  });
  await publicarEventoSaga({
    eventType: 'ReservaLiberada',
    correlationId: contexto.dados.correlationId,
    aggregateId: contexto.dados.comanda.id,
    context: 'Preparo',
    payload: {},
  });

  const comandaCancelada = await pedidoContext.cancelarComandaPorCompensacao(
    contexto.dados.comanda.id,
    motivo
  );
  contexto.dados.comanda = comandaCancelada;
  adicionarEtapa(contexto.etapas, {
    ordem: estornar ? 7 : 5,
    contexto: 'Pedido',
    acao: `Compensação: cancelar comanda ${comandaCancelada.codigo}`,
    status: 'COMPENSADO',
    detalhe: 'Comanda cancelada automaticamente após a falha na SAGA.',
    timestamp: agoraIso(),
  });
  await publicarEventoSaga({
    eventType: 'PedidoCancelado',
    correlationId: contexto.dados.correlationId,
    aggregateId: comandaCancelada.id,
    context: 'Pedido',
    payload: { motivo },
  });

  await salvarCheckpoint(contexto, 'COMPENSADA', undefined, motivo);
  const execucao = await registrarAuditoria(contexto, 'COMPENSADA', motivo);
  return {
    ok: false as const,
    codigoErro,
    motivo,
    comanda: comandaCancelada,
    execucao,
  };
}

async function continuarConfirmacao(contexto: ContextoSaga) {
  await salvarCheckpoint(contexto, 'CONFIRMANDO', 'confirmarComanda');
  try {
    // Confirma primeiro para gerar o código de retirada único (RF-10) e repassá-lo à cozinha.
    // Na retomada, uma comanda já confirmada mantém o mesmo código.
    const comandaAtual = await pedidoContext.obterComanda(contexto.dados.comanda.id);
    const comandaConfirmada =
      comandaAtual?.status === 'CONFIRMADO'
        ? comandaAtual
        : await pedidoContext.confirmarComanda(contexto.dados.comanda.id);
    contexto.dados.comanda = comandaConfirmada;

    // A fila não tem chave única por comanda: verifica antes de enfileirar para não duplicar.
    const fila = await listarFilaComResiliencia(contexto.dados.correlationId);
    const jaEnfileirado = fila.find((item) => item.comandaId === comandaConfirmada.id);
    const preparo =
      jaEnfileirado ??
      (await enfileirarPedidoComResiliencia({
        codigoPedido: comandaConfirmada.codigo,
        comandaId: comandaConfirmada.id,
        usuarioId: contexto.dados.usuarioId,
        usuarioNome: contexto.dados.usuarioNome,
        itens: contexto.dados.itens,
        observacao: comandaConfirmada.observacao,
        codigoRetirada: comandaConfirmada.codigoRetirada,
        correlationId: contexto.dados.correlationId,
      }));
    await confirmarReservaComResiliencia(comandaConfirmada.id, contexto.dados.correlationId);

    adicionarEtapa(contexto.etapas, {
      ordem: 4,
      contexto: 'Preparo',
      acao: `Enviar pedido ${comandaConfirmada.codigo} para a fila da cozinha`,
      status: 'SUCESSO',
      detalhe: 'Comanda confirmada · reserva efetivada · status inicial: recebido',
      timestamp: agoraIso(),
    });
    await publicarEventoSaga({
      eventType: 'PedidoConfirmado',
      correlationId: contexto.dados.correlationId,
      aggregateId: comandaConfirmada.id,
      context: 'Pedido',
      payload: { codigoRetirada: comandaConfirmada.codigoRetirada },
    });

    await salvarCheckpoint(contexto, 'CONCLUIDA');
    const execucao = await registrarAuditoria(contexto, 'CONCLUIDA');
    return { ok: true as const, comanda: comandaConfirmada, preparo, execucao };
  } catch (err) {
    const motivoPreparo =
      err instanceof Error ? err.message : 'Falha ao encaminhar pedido para a fila de preparo.';
    adicionarEtapa(contexto.etapas, {
      ordem: 4,
      contexto: 'Preparo',
      acao: `Enviar pedido ${contexto.dados.comanda.codigo} para a fila da cozinha`,
      status: 'FALHA',
      detalhe: motivoPreparo,
      timestamp: agoraIso(),
    });
    return compensar(contexto, motivoPreparo, 'SERVICO_INDISPONIVEL', true);
  }
}

async function continuarCobranca(contexto: ContextoSaga) {
  await salvarCheckpoint(contexto, 'COBRANDO', 'cobrarPedido');
  const cobranca = await cobrarComResiliencia({
    usuarioId: contexto.dados.usuarioId,
    codigoPedido: contexto.dados.comanda.codigo,
    // ADR-013: a mesma chave idempotente em qualquer reexecução da SAGA.
    paymentAttemptId: contexto.dados.correlationId,
    valor: contexto.dados.total,
    correlationId: contexto.dados.correlationId,
  });

  if ('motivo' in cobranca && cobranca.circuitoAberto) {
    adicionarEtapa(contexto.etapas, {
      ordem: 3,
      contexto: 'Pagamento',
      acao: `Cobrar R$ ${formatarValor(contexto.dados.total)} na carteira digital`,
      status: 'FALHA',
      detalhe: cobranca.motivo,
      timestamp: agoraIso(),
    });
    await salvarCheckpoint(contexto, 'AGUARDANDO', 'cobrarPedido', cobranca.motivo);
    const execucao = await registrarAuditoria(contexto, 'AGUARDANDO', cobranca.motivo);
    return {
      ok: false as const,
      codigoErro: 'SERVICO_INDISPONIVEL' as const,
      motivo: cobranca.motivo,
      comanda: contexto.dados.comanda,
      execucao,
    };
  }

  if (!cobranca.ok) {
    adicionarEtapa(contexto.etapas, {
      ordem: 3,
      contexto: 'Pagamento',
      acao: `Cobrar R$ ${formatarValor(contexto.dados.total)} na carteira digital`,
      status: 'FALHA',
      detalhe: cobranca.motivo,
      timestamp: agoraIso(),
    });
    await publicarEventoSaga({
      eventType: 'PagamentoRecusado',
      correlationId: contexto.dados.correlationId,
      aggregateId: contexto.dados.comanda.id,
      context: 'Pagamento',
      payload: { motivo: cobranca.motivo },
    });
    return compensar(contexto, cobranca.motivo, cobranca.codigoErro, false);
  }

  contexto.dados.cobrancaAprovada = true;
  adicionarEtapa(contexto.etapas, {
    ordem: 3,
    contexto: 'Pagamento',
    acao: `Cobrar R$ ${formatarValor(contexto.dados.total)} na carteira digital`,
    status: 'SUCESSO',
    detalhe: `Pagamento aprovado · saldo restante R$ ${formatarValor(cobranca.saldoApos)}`,
    timestamp: agoraIso(),
  });
  await publicarEventoSaga({
    eventType: 'PagamentoAprovado',
    correlationId: contexto.dados.correlationId,
    aggregateId: contexto.dados.comanda.id,
    context: 'Pagamento',
    payload: { valor: contexto.dados.total },
  });
  return continuarConfirmacao(contexto);
}

async function continuarReserva(contexto: ContextoSaga) {
  await salvarCheckpoint(contexto, 'RESERVANDO', 'reservarPorcao');
  // Passo 2: Preparo reserva a porção ANTES de qualquer cobrança (RF-18).
  let reserva: ResultadoReservaSaga;
  try {
    reserva = await reservarPorcaoComResiliencia({
      pedidoId: contexto.dados.comanda.id,
      turnoId: contexto.dados.turnoId,
      correlationId: contexto.dados.correlationId,
    });
  } catch (err) {
    // Circuit aberto/timeout no modo HTTP: mesma compensação de uma reserva sem vagas.
    reserva = {
      ok: false,
      codigoErro: 'SERVICO_INDISPONIVEL',
      motivo: err instanceof Error ? err.message : 'Preparo indisponível.',
    };
  }

  if (!reserva.ok) {
    adicionarEtapa(contexto.etapas, {
      ordem: 2,
      contexto: 'Preparo',
      acao: `Reservar porção para o pedido ${contexto.dados.comanda.codigo}`,
      status: 'FALHA',
      detalhe: reserva.motivo,
      timestamp: agoraIso(),
    });
    await publicarEventoSaga({
      eventType: 'ReservaFalhou',
      correlationId: contexto.dados.correlationId,
      aggregateId: contexto.dados.comanda.id,
      context: 'Preparo',
      payload: { motivo: reserva.motivo },
    });
    const comandaFalhou = await pedidoContext.cancelarComandaPorCompensacao(
      contexto.dados.comanda.id,
      reserva.motivo,
      'FALHOU'
    );
    contexto.dados.comanda = comandaFalhou;
    adicionarEtapa(contexto.etapas, {
      ordem: 3,
      contexto: 'Pedido',
      acao: `Compensação: marcar comanda ${comandaFalhou.codigo} como FALHOU`,
      status: 'COMPENSADO',
      detalhe: 'Nenhuma cobrança foi realizada e nenhum pedido foi enviado à cozinha.',
      timestamp: agoraIso(),
    });
    await publicarEventoSaga({
      eventType: 'PedidoCancelado',
      correlationId: contexto.dados.correlationId,
      aggregateId: comandaFalhou.id,
      context: 'Pedido',
      payload: { motivo: reserva.motivo },
    });
    await salvarCheckpoint(contexto, 'FALHOU', undefined, reserva.motivo);
    const execucao = await registrarAuditoria(contexto, 'COMPENSADA', reserva.motivo);
    return {
      ok: false as const,
      codigoErro: reserva.codigoErro,
      motivo: reserva.motivo,
      comanda: comandaFalhou,
      execucao,
    };
  }

  contexto.dados.reserva = reserva.reserva;
  adicionarEtapa(contexto.etapas, {
    ordem: 2,
    contexto: 'Preparo',
    acao: `Reservar porção no turno ${reserva.reserva.turnoId}`,
    status: 'SUCESSO',
    detalhe: `Reserva ${reserva.reserva.id} válida até ${new Date(reserva.reserva.expiraEm).toLocaleTimeString('pt-BR')}`,
    timestamp: agoraIso(),
  });
  await publicarEventoSaga({
    eventType: 'PorcaoReservada',
    correlationId: contexto.dados.correlationId,
    aggregateId: contexto.dados.comanda.id,
    context: 'Preparo',
    payload: { turnoId: reserva.reserva.turnoId },
  });
  return continuarCobranca(contexto);
}

async function executarFazerPedidoSagaInterno(input: EntradaSaga) {
  const perfil = urlPagamento()
    ? await obterPerfilHttp(input.usuarioId)
    : await pagamentoContext.obterPerfil(input.usuarioId);
  if (!perfil) {
    throw Object.assign(new Error('Perfil de usuário não encontrado.'), {
      status: 404,
      code: 'PERFIL_NAO_ENCONTRADO',
    });
  }

  const { itens, total } = await pedidoContext.montarItensComanda(input.itens);
  const correlationId = await gerarCorrelationId();
  definirCorrelationId(correlationId);
  const etapas: EtapaSaga[] = [];

  // Passo 1: Pedido registra a comanda como PENDENTE.
  const comandaPendente: Comanda = await pedidoContext.criarComandaPendente({
    usuarioId: perfil.id,
    usuarioNome: perfil.nome,
    itens,
    total,
    observacao: input.observacao,
    correlationId,
  });
  definirOrderId(comandaPendente.codigo);
  adicionarEtapa(etapas, {
    ordem: 1,
    contexto: 'Pedido',
    acao: `Registrar comanda ${comandaPendente.codigo} (PENDENTE)`,
    status: 'SUCESSO',
    detalhe: `${itens.reduce((acc, item) => acc + item.quantidade, 0)} item(ns) · total R$ ${formatarValor(total)}`,
    timestamp: agoraIso(),
  });
  await publicarEventoSaga({
    eventType: 'PedidoCriado',
    correlationId,
    aggregateId: comandaPendente.id,
    context: 'Pedido',
    payload: {
      codigo: comandaPendente.codigo,
      usuarioId: comandaPendente.usuarioId,
      valor: total,
    },
  });

  const contexto: ContextoSaga = {
    dados: {
      correlationId,
      usuarioId: perfil.id,
      usuarioNome: perfil.nome,
      comanda: comandaPendente,
      itens,
      total,
      observacao: input.observacao,
      turnoId: input.turnoId,
    },
    etapas,
    tentativas: 0,
  };
  await salvarCheckpoint(contexto, 'INICIADA', 'criarComandaPendente');
  return continuarReserva(contexto);
}

function reservaExpirada(reserva: { estado: string; expiraEm: string } | undefined): boolean {
  return (
    !reserva ||
    reserva.estado === 'LIBERADA' ||
    new Date(reserva.expiraEm).getTime() <= Date.now()
  );
}

/** Reexecuta o passo persistido com as mesmas chaves idempotentes da execução original. */
async function retomarUm(registro: Awaited<ReturnType<typeof obterSagaPedido>>) {
  if (!registro) return;
  const contexto: ContextoSaga = {
    dados: registro.payload.dados,
    etapas: registro.payload.etapas,
    tentativas: registro.tentativas,
  };

  if (registro.tentativas >= MAX_RETOMADAS) {
    await compensar(
      contexto,
      'Tentativas de retomada esgotadas (máximo 3).',
      'SERVICO_INDISPONIVEL',
      contexto.dados.cobrancaAprovada === true
    );
    return;
  }

  contexto.tentativas = registro.tentativas + 1;
  await salvarCheckpoint(contexto, registro.estado, registro.passoAtual, registro.motivo);

  switch (registro.estado) {
    case 'INICIADA':
    case 'RESERVANDO':
      await continuarReserva(contexto);
      return;
    case 'COBRANDO': {
      const reserva = await obterReservaComResiliencia(
        contexto.dados.comanda.id,
        contexto.dados.correlationId
      );
      if (reservaExpirada(reserva)) {
        await compensar(
          contexto,
          'Reserva expirada antes da confirmação do pagamento.',
          'SERVICO_INDISPONIVEL',
          false
        );
        return;
      }
      await continuarCobranca(contexto);
      return;
    }
    case 'CONFIRMANDO':
      await continuarConfirmacao(contexto);
      return;
    case 'AGUARDANDO': {
      if (circuitoPagamento.estado !== 'closed') {
        await compensar(
          contexto,
          'Circuito do Pagamento ainda aberto na retomada da SAGA.',
          'SERVICO_INDISPONIVEL',
          false
        );
        return;
      }
      const reserva = await obterReservaComResiliencia(
        contexto.dados.comanda.id,
        contexto.dados.correlationId
      );
      if (reservaExpirada(reserva)) {
        await compensar(
          contexto,
          'Reserva expirada enquanto a SAGA aguardava o Pagamento.',
          'SERVICO_INDISPONIVEL',
          false
        );
        return;
      }
      await continuarCobranca(contexto);
      return;
    }
    case 'COMPENSANDO':
      await compensar(
        contexto,
        registro.motivo ?? 'Compensação pendente da SAGA.',
        'SERVICO_INDISPONIVEL',
        contexto.dados.cobrancaAprovada === true
      );
      return;
    default:
      return;
  }
}

export interface ResumoRetomada {
  encontradas: number;
  concluidas: number;
  compensadas: number;
  aguardando: number;
  falhas: number;
}

/** ADR-013: retoma execuções não terminais, no bootstrap e sob demanda (RBAC). */
export async function retomarSagasPendentes(): Promise<ResumoRetomada> {
  const pendentes = await listarSagasPendentes();
  const resumo: ResumoRetomada = {
    encontradas: pendentes.length,
    concluidas: 0,
    compensadas: 0,
    aguardando: 0,
    falhas: 0,
  };

  for (const registro of pendentes) {
    try {
      await retomarUm(registro);
      const atual = await obterSagaPedido(registro.correlationId);
      if (atual?.estado === 'CONCLUIDA') resumo.concluidas++;
      else if (atual?.estado === 'COMPENSADA') resumo.compensadas++;
      else if (atual?.estado === 'AGUARDANDO') resumo.aguardando++;
    } catch (err) {
      resumo.falhas++;
      log('error', 'saga.retomada.falha', {
        correlationId: registro.correlationId,
        motivo: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return resumo;
}
