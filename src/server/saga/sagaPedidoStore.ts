import { Pool } from 'pg';
import { EstadoSagaPedido, PayloadSagaPedido, RegistroSagaPedido } from '../../types/ru';
import { SQL_CRIAR_SAGA_PEDIDO } from '../contexts/pedido';
import { getContextPool, waitForPoolReady } from '../db/pools';

/**
 * ADR-013 / BR-05: repositório da máquina de estados da SAGA no contexto Pedido.
 * Espelho em memória quando `DATABASE_URL_PEDIDO` não está definida; em PostgreSQL
 * a tabela `saga_pedido` é criada por `pedidoContext.init()` e por `initSagaStore()`.
 */

const registrosMemoria = new Map<string, RegistroSagaPedido>();

/** Estados terminais não são retomados; os demais podem ser reexecutados. */
export const ESTADOS_TERMINAIS: EstadoSagaPedido[] = [
  'CONCLUIDA',
  'COMPENSADA',
  'FALHOU',
];

interface SagaPedidoRow {
  pedido_id: string;
  correlation_id: string;
  estado: EstadoSagaPedido;
  passo_atual: string | null;
  tentativas: number;
  payload: PayloadSagaPedido;
  motivo: string | null;
  criado_em: Date | string;
  atualizado_em: Date | string;
}

function mapear(row: SagaPedidoRow): RegistroSagaPedido {
  return {
    pedidoId: row.pedido_id,
    correlationId: row.correlation_id,
    estado: row.estado,
    passoAtual: row.passo_atual ?? undefined,
    tentativas: Number(row.tentativas),
    payload: row.payload,
    motivo: row.motivo ?? undefined,
    criadoEm: new Date(row.criado_em).toISOString(),
    atualizadoEm: new Date(row.atualizado_em).toISOString(),
  };
}

export async function initSagaPedidoStore(): Promise<void> {
  const pool = getContextPool('pedido');
  if (!pool) return;
  await waitForPoolReady(pool, 'pedido');
  await pool.query(SQL_CRIAR_SAGA_PEDIDO);
}

/** Insert ou atualização do checkpoint; `criadoEm` é preservado pelo chamador. */
export async function gravarSagaPedido(registro: RegistroSagaPedido): Promise<void> {
  const pool: Pool | null = getContextPool('pedido');
  if (!pool) {
    registrosMemoria.set(registro.pedidoId, { ...registro });
    return;
  }
  await pool.query(
    `INSERT INTO saga_pedido
       (pedido_id, correlation_id, estado, passo_atual, tentativas, payload, motivo, criado_em, atualizado_em)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
     ON CONFLICT (pedido_id) DO UPDATE SET
       correlation_id = EXCLUDED.correlation_id,
       estado = EXCLUDED.estado,
       passo_atual = EXCLUDED.passo_atual,
       tentativas = EXCLUDED.tentativas,
       payload = EXCLUDED.payload,
       motivo = EXCLUDED.motivo,
       atualizado_em = EXCLUDED.atualizado_em`,
    [
      registro.pedidoId,
      registro.correlationId,
      registro.estado,
      registro.passoAtual ?? null,
      registro.tentativas,
      JSON.stringify(registro.payload),
      registro.motivo ?? null,
      registro.criadoEm,
      registro.atualizadoEm,
    ]
  );
}

export async function obterSagaPedido(
  correlationId: string
): Promise<RegistroSagaPedido | undefined> {
  const pool = getContextPool('pedido');
  if (!pool) {
    return Array.from(registrosMemoria.values())
      .filter((r) => r.correlationId === correlationId)
      .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))[0];
  }
  const res = await pool.query<SagaPedidoRow>(
    `SELECT pedido_id, correlation_id, estado, passo_atual, tentativas, payload, motivo, criado_em, atualizado_em
     FROM saga_pedido WHERE correlation_id = $1 ORDER BY criado_em DESC LIMIT 1`,
    [correlationId]
  );
  return res.rows[0] ? mapear(res.rows[0]) : undefined;
}

export async function listarSagasPendentes(): Promise<RegistroSagaPedido[]> {
  const pool = getContextPool('pedido');
  if (!pool) {
    return Array.from(registrosMemoria.values())
      .filter((r) => !ESTADOS_TERMINAIS.includes(r.estado))
      .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm));
  }
  const res = await pool.query<SagaPedidoRow>(
    `SELECT pedido_id, correlation_id, estado, passo_atual, tentativas, payload, motivo, criado_em, atualizado_em
     FROM saga_pedido WHERE estado <> ALL($1::text[]) ORDER BY criado_em ASC, pedido_id ASC`,
    [ESTADOS_TERMINAIS]
  );
  return res.rows.map(mapear);
}
