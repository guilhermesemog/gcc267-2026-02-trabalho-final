import { beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { getContextPool } from '../db/pools';
import { listarEventos, publicarEvento } from '../readmodel/readModel';
import { eventoIdSaga, retomarSagasPendentes } from '../saga/fazerPedidoSaga';
import { gravarSagaPedido, obterSagaPedido } from '../saga/sagaPedidoStore';
import { DadosSagaPedido, EtapaSaga, ItemComanda } from '../../types/ru';

// BR-05 / ADR-013 — retomada verificada contra os três PostgreSQL (DDL de saga_pedido no Pedido).

const comBanco = Boolean(process.env.DATABASE_URL_PEDIDO);
const itens: ItemComanda[] = [
  { refeicaoId: 'ref-01', nome: 'Prato Tradicional do Dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
];
const sufixo = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

describe.skipIf(!comBanco)('BR-05 — retomada da SAGA no PostgreSQL', () => {
  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
    await pagamentoContext.setSimulacaoIndisponibilidade(false);
  });

  it('retoma execução interrompida sem duplicar cobrança, reserva ou eventos', async () => {
    const usuarioId = `pg-saga-ret-${sufixo()}`;
    await pagamentoContext.criarCarteiraUsuario({
      id: usuarioId,
      nome: 'Retomada SQL',
      vinculo: 'Discente · UFLA',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(usuarioId, 100);

    const correlationId = `SAGA-PG-RM-${sufixo()}`;
    const comanda = await pedidoContext.criarComandaPendente({
      usuarioId,
      usuarioNome: 'Retomada SQL',
      itens,
      total: 11.5,
      correlationId,
    });
    const reserva = await preparoContext.reservarPorcao({ pedidoId: comanda.id, correlationId });
    expect(reserva.ok).toBe(true);
    if (!reserva.ok) return;

    const etapas: EtapaSaga[] = [
      {
        ordem: 1,
        contexto: 'Pedido',
        acao: `Registrar comanda ${comanda.codigo} (PENDENTE)`,
        status: 'SUCESSO',
        detalhe: '1 item · total R$ 11,50',
        timestamp: new Date().toISOString(),
      },
      {
        ordem: 2,
        contexto: 'Preparo',
        acao: 'Reservar porção no turno',
        status: 'SUCESSO',
        detalhe: `Reserva ${reserva.reserva.id}`,
        timestamp: new Date().toISOString(),
      },
    ];
    const dados: DadosSagaPedido = {
      correlationId,
      usuarioId,
      usuarioNome: 'Retomada SQL',
      comanda,
      itens,
      total: 11.5,
    };
    const agora = new Date().toISOString();
    await publicarEvento({
      eventId: eventoIdSaga(correlationId, 'PedidoCriado'),
      eventType: 'PedidoCriado',
      correlationId,
      aggregateId: comanda.id,
      context: 'Pedido',
      payload: { codigo: comanda.codigo, usuarioId, valor: 11.5 },
    });
    await publicarEvento({
      eventId: eventoIdSaga(correlationId, 'PorcaoReservada'),
      eventType: 'PorcaoReservada',
      correlationId,
      aggregateId: comanda.id,
      context: 'Preparo',
      payload: { turnoId: reserva.reserva.turnoId },
    });
    await gravarSagaPedido({
      pedidoId: comanda.id,
      correlationId,
      estado: 'COBRANDO',
      passoAtual: 'cobrarPedido',
      tentativas: 0,
      payload: { dados, etapas },
      criadoEm: agora,
      atualizadoEm: agora,
    });

    const resumo = await retomarSagasPendentes();
    expect(resumo.concluidas).toBeGreaterThanOrEqual(1);

    const registro = await obterSagaPedido(correlationId);
    expect(registro?.estado).toBe('CONCLUIDA');
    expect(registro?.tentativas).toBe(1);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(88.5);

    const debitos = (await pagamentoContext.obterLedger(usuarioId)).filter(
      (e) => e.correlationId === correlationId && e.tipo === 'DEBITO_EFETUADO'
    );
    expect(debitos).toHaveLength(1);

    const poolPreparo = getContextPool('preparo')!;
    const reservas = await poolPreparo.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM reservas WHERE pedido_id = $1',
      [comanda.id]
    );
    expect(Number(reservas.rows[0].total)).toBe(1);

    const poolPedido = getContextPool('pedido')!;
    const linhasSaga = await poolPedido.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM saga_pedido WHERE correlation_id = $1',
      [correlationId]
    );
    expect(Number(linhasSaga.rows[0].total)).toBe(1);

    const eventos = (await listarEventos()).filter((e) => e.correlationId === correlationId);
    expect(eventos.map((e) => e.eventType)).toEqual([
      'PedidoCriado',
      'PorcaoReservada',
      'PagamentoAprovado',
      'PedidoConfirmado',
    ]);
    expect(
      eventos.filter((e) => e.eventId === eventoIdSaga(correlationId, 'PagamentoAprovado'))
    ).toHaveLength(1);
  });
});
