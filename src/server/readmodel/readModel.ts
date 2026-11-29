import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { registrarLogEvento } from '../db/observabilidade';
import { getContextPool } from '../db/pools';
import type { EventoDominio, EventoInput } from './eventos';
import { SQL_CRIAR_PROCESSED_MESSAGES } from './consumidor';
import { initMessaging } from './messaging';
import { drenarOutbox, gravarEventoNaOutbox, SQL_CRIAR_OUTBOX } from './outbox';
import {
  aplicarEvento,
  eventosStore,
  mapEvento,
  mapPedido,
  modelStore,
  PedidoConsulta,
} from './projecao';

/**
 * RF-21/RF-22 — read model de "Meus pedidos" e "Painel do turno" (D4/ADR-010).
 * `publicarEvento()` apenas grava na outbox; o consumidor aplica a projeção e alimenta
 * `readmodel.eventos`, preservando o replay.
 */

export type { ContextoEvento, EventoDominio, EventoInput } from './eventos';
export type { PedidoConsulta } from './projecao';

interface PedidoConsultaRow {
  pedido_id: string;
  codigo: string;
  usuario_id: string;
  status_pedido: string;
  status_pagamento: string | null;
  status_preparo: string | null;
  codigo_retirada: string | null;
  valor: number;
  turno_id: string | null;
  motivo: string | null;
  atualizado_em: Date | string;
}

interface EventoRow {
  event_id: string;
  event_type: string;
  occurred_at: Date | string;
  correlation_id: string;
  aggregate_id: string;
  version: number;
  contexto: string;
  payload: Record<string, unknown>;
}

let schemaReady = false;

async function ensureSchema(): Promise<void> {
  if (schemaReady) return;
  const pool = getContextPool('pedido');
  if (!pool) {
    schemaReady = true;
    return;
  }
  await pool.query(`CREATE SCHEMA IF NOT EXISTS readmodel`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS readmodel.eventos (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      occurred_at TIMESTAMPTZ NOT NULL,
      correlation_id TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      contexto TEXT NOT NULL,
      payload JSONB NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS readmodel.pedidos (
      pedido_id TEXT PRIMARY KEY,
      codigo TEXT NOT NULL,
      usuario_id TEXT NOT NULL,
      status_pedido TEXT NOT NULL,
      status_pagamento TEXT,
      status_preparo TEXT,
      codigo_retirada TEXT,
      valor DOUBLE PRECISION NOT NULL,
      turno_id TEXT,
      motivo TEXT,
      atualizado_em TIMESTAMPTZ NOT NULL
    )
  `);
  await pool.query(SQL_CRIAR_OUTBOX);
  await pool.query(SQL_CRIAR_PROCESSED_MESSAGES);
  schemaReady = true;
}

export async function initReadModel(): Promise<void> {
  await ensureSchema();
  await initMessaging();
}

/**
 * Grava o evento na outbox. Com `client`, a inserção usa a transação do agregado;
 * sem `client`, o relay tenta a publicação imediatamente e retém o evento se falhar.
 */
export async function publicarEvento(input: EventoInput, client?: PoolClient): Promise<void> {
  await ensureSchema();
  await initMessaging();

  const evento: EventoDominio = {
    eventId: input.eventId ?? randomUUID(),
    eventType: input.eventType,
    occurredAt: input.occurredAt ?? new Date().toISOString(),
    correlationId: input.correlationId,
    aggregateId: input.aggregateId,
    version: input.version ?? 1,
    context: input.context,
    payload: input.payload,
  };

  registrarLogEvento({
    eventType: evento.eventType,
    correlationId: evento.correlationId,
    aggregateId: evento.aggregateId,
    context: evento.context,
  });
  await gravarEventoNaOutbox(evento, client);
  if (!client) {
    await drenarOutbox();
  }
}

export async function listarEventos(): Promise<EventoDominio[]> {
  await ensureSchema();
  const pool = getContextPool('pedido');
  if (!pool) return [...eventosStore];
  const res = await pool.query<EventoRow>(
    `SELECT event_id, event_type, occurred_at, correlation_id, aggregate_id, version, contexto, payload
     FROM readmodel.eventos ORDER BY occurred_at ASC, event_id ASC`
  );
  return res.rows.map(mapEvento);
}

export async function limparReadModel(): Promise<void> {
  await ensureSchema();
  const pool = getContextPool('pedido');
  if (!pool) {
    modelStore.clear();
    return;
  }
  await pool.query(`DELETE FROM readmodel.pedidos`);
}

/** RF-22: reconstrói a projeção integralmente a partir dos eventos consumidos. */
export async function reconstruirReadModel(): Promise<number> {
  await limparReadModel();
  const eventos = await listarEventos();
  for (const evento of eventos) {
    await aplicarEvento(evento);
  }
  return eventos.length;
}

export async function obterMeusPedidos(usuarioId: string): Promise<PedidoConsulta[]> {
  await ensureSchema();
  const pool = getContextPool('pedido');
  if (!pool) {
    return Array.from(modelStore.values())
      .filter((p) => p.usuarioId === usuarioId)
      .sort((a, b) => b.atualizadoEm.localeCompare(a.atualizadoEm))
      .map((p) => ({ ...p }));
  }
  const res = await pool.query<PedidoConsultaRow>(
    `SELECT pedido_id, codigo, usuario_id, status_pedido, status_pagamento, status_preparo,
            codigo_retirada, valor, turno_id, motivo, atualizado_em
     FROM readmodel.pedidos WHERE usuario_id = $1 ORDER BY atualizado_em DESC`,
    [usuarioId]
  );
  return res.rows.map(mapPedido);
}

export async function obterPainelTurno(turnoId: string): Promise<PedidoConsulta[]> {
  await ensureSchema();
  const pool = getContextPool('pedido');
  if (!pool) {
    return Array.from(modelStore.values())
      .filter((p) => p.turnoId === turnoId)
      .sort((a, b) => b.atualizadoEm.localeCompare(a.atualizadoEm))
      .map((p) => ({ ...p }));
  }
  const res = await pool.query<PedidoConsultaRow>(
    `SELECT pedido_id, codigo, usuario_id, status_pedido, status_pagamento, status_preparo,
            codigo_retirada, valor, turno_id, motivo, atualizado_em
     FROM readmodel.pedidos WHERE turno_id = $1 ORDER BY atualizado_em DESC`,
    [turnoId]
  );
  return res.rows.map(mapPedido);
}
