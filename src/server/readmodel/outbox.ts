import type { Pool, PoolClient } from 'pg';
import { getContextPool, ContextoDbNome } from '../db/pools';
import { getBus } from './bus';
import { EventoDominio } from './eventos';

/**
 * ADR-010: tabela `outbox` em cada contexto. A gravação acontece na mesma transação do
 * agregado quando o chamador injeta o `client`; o relay publica depois do COMMIT.
 */
export const SQL_CRIAR_OUTBOX = `
  CREATE TABLE IF NOT EXISTS outbox (
    id BIGSERIAL PRIMARY KEY,
    event_id TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    correlation_id TEXT NOT NULL,
    aggregate_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    contexto TEXT NOT NULL,
    payload JSONB NOT NULL,
    publicado_em TIMESTAMPTZ,
    tentativas INTEGER NOT NULL DEFAULT 0,
    ultimo_erro TEXT,
    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )
`;

interface OutboxRow {
  id: number;
  event_id: string;
  event_type: string;
  occurred_at: Date | string;
  correlation_id: string;
  aggregate_id: string;
  version: number;
  contexto: string;
  payload: Record<string, unknown>;
}

export interface ItemOutbox {
  contexto: ContextoDbNome | 'memoria';
  id: string;
  evento: EventoDominio;
}

interface ItemOutboxMemoria extends ItemOutbox {
  publicado: boolean;
  tentativas: number;
}

const outboxMemoria: ItemOutboxMemoria[] = [];
const contextos: ContextoDbNome[] = ['pedido', 'pagamento', 'preparo'];

function contextoDoEvento(evento: EventoDominio): ContextoDbNome {
  if (evento.context === 'Pagamento') return 'pagamento';
  if (evento.context === 'Preparo') return 'preparo';
  return 'pedido';
}

function valoresDoEvento(evento: EventoDominio): unknown[] {
  return [
    evento.eventId,
    evento.eventType,
    evento.occurredAt,
    evento.correlationId,
    evento.aggregateId,
    evento.version,
    evento.context,
    JSON.stringify(evento.payload),
  ];
}

const SQL_INSERIR = `
  INSERT INTO outbox (event_id, event_type, occurred_at, correlation_id, aggregate_id,
                      version, contexto, payload)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
  ON CONFLICT (event_id) DO NOTHING
`;

type Queryable = Pick<Pool, 'query'> | PoolClient;

/** Grava na outbox. Com `client`, a linha faz parte da transação aberta pelo agregado. */
export async function gravarEventoNaOutbox(
  evento: EventoDominio,
  client?: Queryable
): Promise<void> {
  if (client) {
    await client.query(SQL_INSERIR, valoresDoEvento(evento));
    return;
  }

  const pool = getContextPool(contextoDoEvento(evento));
  if (!pool) {
    if (!outboxMemoria.some((item) => item.evento.eventId === evento.eventId)) {
      outboxMemoria.push({
        contexto: 'memoria',
        id: evento.eventId,
        evento,
        publicado: false,
        tentativas: 0,
      });
    }
    return;
  }

  const conexao = await pool.connect();
  try {
    await conexao.query('BEGIN');
    await conexao.query(SQL_INSERIR, valoresDoEvento(evento));
    await conexao.query('COMMIT');
  } catch (erro) {
    await conexao.query('ROLLBACK');
    throw erro;
  } finally {
    conexao.release();
  }
}

function mapearLinha(contexto: ContextoDbNome, linha: OutboxRow): ItemOutbox {
  return {
    contexto,
    id: String(linha.id),
    evento: {
      eventId: linha.event_id,
      eventType: linha.event_type,
      occurredAt: new Date(linha.occurred_at).toISOString(),
      correlationId: linha.correlation_id,
      aggregateId: linha.aggregate_id,
      version: Number(linha.version),
      context: linha.contexto as EventoDominio['context'],
      payload: linha.payload ?? {},
    },
  };
}

/** Eventos ainda não publicados no broker (inclui o fallback em memória). */
export async function listarOutboxPendentes(): Promise<ItemOutbox[]> {
  const pendentes: ItemOutbox[] = outboxMemoria
    .filter((item) => !item.publicado)
    .map(({ contexto, id, evento }) => ({ contexto, id, evento }));

  for (const contexto of contextos) {
    const pool = getContextPool(contexto);
    if (!pool) continue;
    const res = await pool.query<OutboxRow>(
      `SELECT id, event_id, event_type, occurred_at, correlation_id, aggregate_id,
              version, contexto, payload
       FROM outbox WHERE publicado_em IS NULL ORDER BY criado_em ASC, id ASC`
    );
    pendentes.push(...res.rows.map((linha) => mapearLinha(contexto, linha)));
  }
  return pendentes;
}

async function marcarPublicado(item: ItemOutbox): Promise<void> {
  if (item.contexto === 'memoria') {
    const registro = outboxMemoria.find((registroLocal) => registroLocal.id === item.id);
    if (registro) registro.publicado = true;
    return;
  }
  const pool = getContextPool(item.contexto);
  await pool!.query('UPDATE outbox SET publicado_em = NOW() WHERE id = $1', [Number(item.id)]);
}

async function registrarFalha(item: ItemOutbox, erro: string): Promise<void> {
  if (item.contexto === 'memoria') {
    const registro = outboxMemoria.find((registroLocal) => registroLocal.id === item.id);
    if (registro) {
      registro.tentativas++;
      registro.publicado = false;
    }
    return;
  }
  const pool = getContextPool(item.contexto);
  await pool!.query(
    `UPDATE outbox SET tentativas = tentativas + 1, ultimo_erro = $2 WHERE id = $1`,
    [Number(item.id), erro]
  );
}

/** Relay: publica pendentes; falha do broker mantém o evento retido para a próxima passada. */
export async function drenarOutbox(): Promise<{ publicados: number; pendentes: number }> {
  const bus = getBus();
  let publicados = 0;
  for (const item of await listarOutboxPendentes()) {
    try {
      await bus.publicar(item.evento);
      await marcarPublicado(item);
      publicados++;
    } catch (erro) {
      await registrarFalha(item, erro instanceof Error ? erro.message : String(erro));
    }
  }
  return { publicados, pendentes: (await listarOutboxPendentes()).length };
}

/** Auxiliar de teste: conta linhas da outbox (SQL e memória) para um `eventId`. */
export async function contarOutboxPorEvento(eventId: string): Promise<number> {
  let total = outboxMemoria.filter((item) => item.evento.eventId === eventId).length;
  for (const contexto of contextos) {
    const pool = getContextPool(contexto);
    if (!pool) continue;
    const res = await pool.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM outbox WHERE event_id = $1',
      [eventId]
    );
    total += Number(res.rows[0]?.total ?? 0);
  }
  return total;
}
