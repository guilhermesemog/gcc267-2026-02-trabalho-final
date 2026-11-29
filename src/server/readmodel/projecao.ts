import type { Pool, PoolClient } from 'pg';
import { getContextPool } from '../db/pools';
import { EventoDominio } from './eventos';

/**
 * Projeção CQRS de "Meus pedidos" / "Painel do turno" (RF-21/RF-22).
 * Agora é aplicada somente pelo consumidor de eventos, nunca por `publicarEvento()` diretamente.
 */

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
  contexto: string;
  payload: Record<string, unknown>;
}

/** Stores usados quando nenhuma `DATABASE_URL_*` está configurada. */
export const eventosStore: EventoDominio[] = [];
export const modelStore = new Map<string, PedidoConsulta>();

export function projetar(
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

export function mapEvento(row: EventoRow): EventoDominio {
  return {
    eventId: row.event_id,
    eventType: row.event_type,
    occurredAt: new Date(row.occurred_at).toISOString(),
    correlationId: row.correlation_id,
    aggregateId: row.aggregate_id,
    version: Number(row.version),
    context: row.contexto as EventoDominio['context'],
    payload: row.payload ?? {},
  };
}

export function mapPedido(row: PedidoConsultaRow): PedidoConsulta {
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

type Queryable = Pick<Pool, 'query'> | PoolClient;

/** Aplica a projeção. Com `client`, participa da mesma transação do consumidor. */
export async function aplicarEvento(evento: EventoDominio, client?: Queryable): Promise<void> {
  const conexao: Queryable | null = client ?? getContextPool('pedido');
  if (!conexao) {
    const proximo = projetar(modelStore.get(evento.aggregateId), evento);
    modelStore.set(evento.aggregateId, proximo);
    return;
  }

  const atualRes = await conexao.query<PedidoConsultaRow>(
    `SELECT pedido_id, codigo, usuario_id, status_pedido, status_pagamento, status_preparo,
            codigo_retirada, valor, turno_id, motivo, atualizado_em
     FROM readmodel.pedidos WHERE pedido_id = $1`,
    [evento.aggregateId]
  );
  const proximo = projetar(atualRes.rows[0] ? mapPedido(atualRes.rows[0]) : undefined, evento);
  await conexao.query(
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
