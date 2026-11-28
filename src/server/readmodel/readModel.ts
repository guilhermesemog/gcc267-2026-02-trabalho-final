import { randomUUID } from 'node:crypto';
import { getContextPool } from '../db/pools';

/**
 * RF-21/RF-22 — read model de "Meus pedidos" e "Painel do turno".
 * Simplificação atual: eventos são publicados por um barramento em processo e persistidos
 * em `readmodel.eventos`; a troca por RabbitMQ + Outbox (D4) não altera as projeções.
 */

export type ContextoEvento = 'Pedido' | 'Pagamento' | 'Preparo';

export interface EventoDominio {
  eventId: string;
  eventType: string;
  occurredAt: string;
  correlationId: string;
  aggregateId: string;
  version: number;
  context: ContextoEvento;
  payload: Record<string, unknown>;
}

export type EventoInput = Omit<EventoDominio, 'eventId' | 'occurredAt' | 'version'> &
  Partial<Pick<EventoDominio, 'eventId' | 'occurredAt' | 'version'>>;

export interface PedidoConsulta {
  pedidoId: string;
  codigo: string;
  usuarioId: string;
  statusPedido: string;
  statusPagamento?: string;
  statusPreparo?: string;
  codigoRetirada?: string;
  valor: number;
  turnoId?: string;
  motivo?: string;
  atualizadoEm: string;
}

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
  contexto: ContextoEvento;
  payload: Record<string, unknown>;
}

const eventosStore: EventoDominio[] = [];
const modelStore = new Map<string, PedidoConsulta>();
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
  schemaReady = true;
}

export async function initReadModel(): Promise<void> {
  await ensureSchema();
}

function projetar(
  atual: PedidoConsulta | undefined,
  evento: EventoDominio
): PedidoConsulta {
  const base: PedidoConsulta = atual ?? {
    pedidoId: evento.aggregateId,
    codigo: String(evento.payload.codigo ?? ''),
    usuarioId: String(evento.payload.usuarioId ?? ''),
    statusPedido: 'PENDENTE',
    valor: Number(evento.payload.valor ?? 0),
    atualizadoEm: evento.occurredAt,
  };
  const proximo: PedidoConsulta = { ...base, atualizadoEm: evento.occurredAt };

  switch (evento.eventType) {
    case 'PedidoCriado':
      proximo.statusPedido = 'PENDENTE';
      break;
    case 'PorcaoReservada':
      proximo.statusPedido = 'PORCAO_RESERVADA';
      proximo.statusPreparo = 'reservado';
      proximo.turnoId = String(evento.payload.turnoId ?? base.turnoId ?? '');
      break;
    case 'ReservaFalhou':
      proximo.statusPedido = 'FALHOU';
      proximo.statusPreparo = 'sem_vagas';
      proximo.motivo = String(evento.payload.motivo ?? '');
      break;
    case 'ReservaLiberada':
      proximo.statusPreparo = 'liberado';
      break;
    case 'PagamentoAprovado':
      proximo.statusPagamento = 'APROVADO';
      break;
    case 'PagamentoRecusado':
      proximo.statusPagamento = 'RECUSADO';
      proximo.motivo = String(evento.payload.motivo ?? base.motivo ?? '');
      break;
    case 'PagamentoEstornado':
      proximo.statusPagamento = 'ESTORNADO';
      break;
    case 'PedidoConfirmado':
      proximo.statusPedido = 'CONFIRMADO';
      proximo.codigoRetirada = String(evento.payload.codigoRetirada ?? base.codigoRetirada ?? '');
      break;
    case 'PedidoCancelado':
      proximo.statusPedido = 'CANCELADO';
      proximo.motivo = String(evento.payload.motivo ?? base.motivo ?? '');
      break;
    case 'PreparoIniciado':
      proximo.statusPreparo = 'em_preparo';
      break;
    case 'PedidoPronto':
      proximo.statusPreparo = 'pronto';
      break;
    case 'PedidoRetirado':
      proximo.statusPreparo = 'retirado';
      break;
    default:
      break;
  }
  return proximo;
}

function mapEvento(row: EventoRow): EventoDominio {
  return {
    eventId: row.event_id,
    eventType: row.event_type,
    occurredAt: new Date(row.occurred_at).toISOString(),
    correlationId: row.correlation_id,
    aggregateId: row.aggregate_id,
    version: Number(row.version),
    context: row.contexto,
    payload: row.payload ?? {},
  };
}

function mapPedido(row: PedidoConsultaRow): PedidoConsulta {
  return {
    pedidoId: row.pedido_id,
    codigo: row.codigo,
    usuarioId: row.usuario_id,
    statusPedido: row.status_pedido,
    statusPagamento: row.status_pagamento || undefined,
    statusPreparo: row.status_preparo || undefined,
    codigoRetirada: row.codigo_retirada || undefined,
    valor: Number(row.valor),
    turnoId: row.turno_id || undefined,
    motivo: row.motivo || undefined,
    atualizadoEm: new Date(row.atualizado_em).toISOString(),
  };
}

async function aplicarEvento(evento: EventoDominio): Promise<void> {
  const pool = getContextPool('pedido');
  if (!pool) {
    const proximo = projetar(modelStore.get(evento.aggregateId), evento);
    modelStore.set(evento.aggregateId, proximo);
    return;
  }

  const atualRes = await pool.query<PedidoConsultaRow>(
    `SELECT pedido_id, codigo, usuario_id, status_pedido, status_pagamento, status_preparo,
            codigo_retirada, valor, turno_id, motivo, atualizado_em
     FROM readmodel.pedidos WHERE pedido_id = $1`,
    [evento.aggregateId]
  );
  const proximo = projetar(atualRes.rows[0] ? mapPedido(atualRes.rows[0]) : undefined, evento);
  await pool.query(
    `INSERT INTO readmodel.pedidos (pedido_id, codigo, usuario_id, status_pedido, status_pagamento,
       status_preparo, codigo_retirada, valor, turno_id, motivo, atualizado_em)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (pedido_id) DO UPDATE SET
       codigo = EXCLUDED.codigo,
       usuario_id = EXCLUDED.usuario_id,
       status_pedido = EXCLUDED.status_pedido,
       status_pagamento = EXCLUDED.status_pagamento,
       status_preparo = EXCLUDED.status_preparo,
       codigo_retirada = EXCLUDED.codigo_retirada,
       valor = EXCLUDED.valor,
       turno_id = EXCLUDED.turno_id,
       motivo = EXCLUDED.motivo,
       atualizado_em = EXCLUDED.atualizado_em`,
    [
      proximo.pedidoId,
      proximo.codigo,
      proximo.usuarioId,
      proximo.statusPedido,
      proximo.statusPagamento ?? null,
      proximo.statusPreparo ?? null,
      proximo.codigoRetirada ?? null,
      proximo.valor,
      proximo.turnoId ?? null,
      proximo.motivo ?? null,
      proximo.atualizadoEm,
    ]
  );
}

/** Publica um evento no store e aplica a projeção correspondente. */
export async function publicarEvento(input: EventoInput): Promise<void> {
  await ensureSchema();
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

  const pool = getContextPool('pedido');
  if (!pool) {
    eventosStore.push(evento);
  } else {
    await pool.query(
      `INSERT INTO readmodel.eventos (event_id, event_type, occurred_at, correlation_id, aggregate_id, version, contexto, payload)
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
  }
  await aplicarEvento(evento);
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

/** RF-22: reconstrói a projeção integralmente a partir do event store. */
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
