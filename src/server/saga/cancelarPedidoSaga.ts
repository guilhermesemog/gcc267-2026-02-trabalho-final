import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { publicarEvento } from '../readmodel/readModel';

/** RF-08: cancelamento permitido até 15 minutos antes do início do turno. */
const MINUTOS_ANTES_TURNO = 15;

function falha(status: number, code: string, mensagem: string): never {
  throw Object.assign(new Error(mensagem), { status, code });
}

export async function executarCancelarPedidoSaga(input: {
  comandaId: string;
  usuarioId: string;
}) {
  const comanda = await pedidoContext.obterComanda(input.comandaId);
  if (!comanda) {
    falha(404, 'PEDIDO_NAO_ENCONTRADO', 'Pedido não encontrado.');
  }
  if (comanda.usuarioId !== input.usuarioId) {
    falha(403, 'ACESSO_NEGADO', 'Você não pode cancelar o pedido de outro comensal.');
  }

  // Idempotência: um segundo cancelamento não estorna novamente.
  if (comanda.status === 'CANCELADO_USUARIO') {
    return { ok: true as const, comanda, estornado: false };
  }
  if (comanda.status !== 'CONFIRMADO') {
    falha(409, 'CANCELAMENTO_INDEVIDO', 'Este pedido não pode mais ser cancelado.');
  }

  const reserva = await preparoContext.obterReserva(comanda.id);
  if (reserva) {
    const turno = await preparoContext.obterTurno(reserva.turnoId);
    if (turno) {
      const [ano, mes, dia] = turno.data.split('-').map(Number);
      const [hora, minuto] = turno.inicio.split(':').map(Number);
      const inicioTurno = new Date(ano, mes - 1, dia, hora, minuto).getTime();
      if (Date.now() >= inicioTurno - MINUTOS_ANTES_TURNO * 60_000) {
        falha(
          409,
          'PRAZO_CANCELAMENTO',
          `O cancelamento deve ser feito até ${MINUTOS_ANTES_TURNO} minutos antes do turno.`
        );
      }
    }
  }

  await pagamentoContext.estornarCobranca({
    usuarioId: comanda.usuarioId,
    codigoPedido: comanda.codigo,
    paymentAttemptId: comanda.correlationId,
    valor: comanda.total,
    correlationId: comanda.correlationId,
    motivo: 'Cancelamento solicitado pelo comensal',
  });

  await publicarEvento({
    eventType: 'PagamentoEstornado',
    correlationId: comanda.correlationId,
    aggregateId: comanda.id,
    context: 'Pagamento',
    payload: { motivo: 'Cancelamento solicitado pelo comensal' },
  });
  await preparoContext.liberarReserva(comanda.id);
  await publicarEvento({
    eventType: 'ReservaLiberada',
    correlationId: comanda.correlationId,
    aggregateId: comanda.id,
    context: 'Preparo',
    payload: {},
  });
  const cancelada = await pedidoContext.cancelarComandaPorCompensacao(
    comanda.id,
    'Cancelado pelo comensal',
    'CANCELADO_USUARIO'
  );
  await publicarEvento({
    eventType: 'PedidoCancelado',
    correlationId: comanda.correlationId,
    aggregateId: comanda.id,
    context: 'Pedido',
    payload: { motivo: 'Cancelado pelo comensal' },
  });

  return { ok: true as const, comanda: cancelada, estornado: true };
}
