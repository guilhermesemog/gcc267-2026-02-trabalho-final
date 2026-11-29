import type { PoolClient } from 'pg';
import { getContextPool } from '../db/pools';
import type { EventoDominio } from './eventos';
import { aplicarEvento, eventosStore } from './projecao';
import { FILA_READMODEL } from './topologia';

/**
 * ADR-010: o registrador `processed_messages(fila, event_id)` é gravado na MESMA transação
 * da projeção e do event store. Redelivery (at-least-once) produz efeito único.
 */
export const SQL_CRIAR_PROCESSED_MESSAGES = `
  CREATE TABLE IF NOT EXISTS processed_messages (
    fila TEXT NOT NULL,
    event_id TEXT NOT NULL,
    processado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (fila, event_id)
  )
`;

const processadosMemoria = new Set<string>();

export async function contarMensagensProcessadas(): Promise<number> {
  const pool = getContextPool('pedido');
  if (!pool) return processadosMemoria.size;
  const res = await pool.query<{ total: number }>(
    'SELECT COUNT(*)::int AS total FROM processed_messages'
  );
  return Number(res.rows[0]?.total ?? 0);
}

/** Retorna `true` quando o evento foi aplicado; `false` quando já era conhecido. */
export async function consumirEventoReadModel(evento: EventoDominio): Promise<boolean> {
  const chave = `${FILA_READMODEL}::${evento.eventId}`;
  const pool = getContextPool('pedido');

  if (!pool) {
    if (processadosMemoria.has(chave)) return false;
    processadosMemoria.add(chave);
    eventosStore.push(evento);
    await aplicarEvento(evento);
    return true;
  }

  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const registrado = await client.query(
      `INSERT INTO processed_messages (fila, event_id) VALUES ($1, $2)
       ON CONFLICT (fila, event_id) DO NOTHING RETURNING event_id`,
      [FILA_READMODEL, evento.eventId]
    );
    if (!registrado.rows[0]) {
      await client.query('COMMIT');
      return false;
    }

    // RF-22: o event store é alimentado pelo consumidor, preservando o replay.
    await client.query(
      `INSERT INTO readmodel.eventos (event_id, event_type, occurred_at, correlation_id,
                                      aggregate_id, version, contexto, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        evento.eventId,
        evento.eventType,
        evento.occurredAt,
        evento.correlationId,
        evento.aggregateId,
        evento.version,
        evento.context,
        JSON.stringify(evento.payload),
      ]
    );
    await aplicarEvento(evento, client);
    await client.query('COMMIT');
    return true;
  } catch (erro) {
    await client.query('ROLLBACK');
    throw erro;
  } finally {
    client.release();
  }
}
