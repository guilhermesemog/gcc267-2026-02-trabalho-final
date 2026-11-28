import { afterEach, describe, expect, it, vi } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { obterContexto } from '../db/observabilidade';
import { contarMensagensProcessadas } from '../readmodel/consumidor';
import { contarOutboxPorEvento } from '../readmodel/outbox';
import { listarEventos, publicarEvento } from '../readmodel/readModel';
import {
  circuitoPagamento,
  eventoIdSaga,
  executarFazerPedidoSaga,
  retomarSagasPendentes,
} from '../saga/fazerPedidoSaga';
import {
  gravarSagaPedido,
  listarSagasPendentes,
  obterSagaPedido,
} from '../saga/sagaPedidoStore';
import {
  DadosSagaPedido,
  EstadoSagaPedido,
  EtapaSaga,
  ItemComanda,
} from '../../types/ru';

// BR-05 / ADR-013 — retomada da SAGA após interrupção em passo intermediário.

const itens: ItemComanda[] = [
  { refeicaoId: 'ref-01', nome: 'Prato Tradicional do Dia', quantidade: 1, precoUnitario: 11.5, subtotal: 11.5 },
];

const sufixo = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function usuarioComSaldo(saldo: number) {
  const id = `saga-retomada-${sufixo()}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste retomada SAGA',
    vinculo: 'Discente · UFLA',
    unidade: 'RU',
  });
  if (saldo > 0) await pagamentoContext.recarregarCarteira(id, saldo);
  return id;
}

/**
 * Simula um "reinício": comanda e reserva já persistidas, evento já gravado e execução
 * interrompida em `estado` antes da chamada ao próximo contexto.
 */
async function interromperSaga(options: {
  estado: EstadoSagaPedido;
  passoAtual: string;
  tentativas?: number;
}) {
  const usuarioId = await usuarioComSaldo(100);
  const correlationId = `SAGA-RM-${sufixo()}`;
  const comanda = await pedidoContext.criarComandaPendente({
    usuarioId,
    usuarioNome: 'Teste retomada SAGA',
    itens,
    total: 11.5,
    correlationId,
  });
  const reserva = await preparoContext.reservarPorcao({ pedidoId: comanda.id, correlationId });
  expect(reserva.ok).toBe(true);
  if (!reserva.ok) throw new Error('reserva não criada');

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
      acao: `Reservar porção no turno ${reserva.reserva.turnoId}`,
      status: 'SUCESSO',
      detalhe: `Reserva ${reserva.reserva.id}`,
      timestamp: new Date().toISOString(),
    },
  ];
  const dados: DadosSagaPedido = {
    correlationId,
    usuarioId,
    usuarioNome: 'Teste retomada SAGA',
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
    estado: options.estado,
    passoAtual: options.passoAtual,
    tentativas: options.tentativas ?? 0,
    payload: { dados, etapas },
    motivo: undefined,
    criadoEm: agora,
    atualizadoEm: agora,
  });

  return { usuarioId, correlationId, comanda, reserva: reserva.reserva };
}

afterEach(async () => {
  vi.restoreAllMocks();
  circuitoPagamento.reset();
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
});

describe('BR-05 — estado persistido e retomada da SAGA', () => {
  it('retomada após reinício conclui sem cobrar duas vezes, duplicar reserva ou eventos', async () => {
    const c = await interromperSaga({ estado: 'COBRANDO', passoAtual: 'cobrarPedido' });
    const reservar = vi.spyOn(preparoContext, 'reservarPorcao');
    const mensagensAntes = await contarMensagensProcessadas();
    const eventosAntes = (await listarEventos()).filter((e) => e.correlationId === c.correlationId);

    expect(eventosAntes.map((e) => e.eventType)).toEqual(['PedidoCriado', 'PorcaoReservada']);
    expect((await obterSagaPedido(c.correlationId))?.estado).toBe('COBRANDO');

    await retomarSagasPendentes();

    const registro = await obterSagaPedido(c.correlationId);
    expect(registro?.estado).toBe('CONCLUIDA');
    expect(registro?.tentativas).toBe(1);
    expect(reservar).not.toHaveBeenCalled();
    expect((await preparoContext.obterReserva(c.comanda.id))?.id).toBe(c.reserva.id);
    expect((await pagamentoContext.obterCarteira(c.usuarioId))?.perfil.saldo).toBe(88.5);

    const ledger = (await pagamentoContext.obterLedger(c.usuarioId)).filter(
      (e) => e.correlationId === c.correlationId && e.tipo === 'DEBITO_EFETUADO'
    );
    expect(ledger).toHaveLength(1);
    expect(
      (await listarEventos())
        .filter((e) => e.correlationId === c.correlationId)
        .map((e) => e.eventType)
    ).toEqual(['PedidoCriado', 'PorcaoReservada', 'PagamentoAprovado', 'PedidoConfirmado']);
    expect(await contarOutboxPorEvento(eventoIdSaga(c.correlationId, 'PagamentoAprovado'))).toBe(1);
    expect(await contarMensagensProcessadas()).toBe(mensagensAntes + 2);
    expect(await listarSagasPendentes()).toHaveLength(0);
  });

  it('persiste a transição antes de chamar o Preparo e o Pagamento', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const estadosObservados: string[] = [];
    const reservarOriginal = preparoContext.reservarPorcao.bind(preparoContext);
    const cobrarOriginal = pagamentoContext.cobrarPedido.bind(pagamentoContext);

    vi.spyOn(preparoContext, 'reservarPorcao').mockImplementation(async (input) => {
      const registro = await obterSagaPedido(obterContexto()!.correlationId!);
      estadosObservados.push(`reserva:${registro?.estado}`);
      return reservarOriginal(input);
    });
    vi.spyOn(pagamentoContext, 'cobrarPedido').mockImplementation(async (input) => {
      const registro = await obterSagaPedido(obterContexto()!.correlationId!);
      estadosObservados.push(`cobranca:${registro?.estado}`);
      return cobrarOriginal(input);
    });

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado.ok).toBe(true);
    expect(estadosObservados).toEqual(['reserva:RESERVANDO', 'cobranca:COBRANDO']);
    if (resultado.ok) {
      expect((await obterSagaPedido(resultado.execucao.correlationId))?.estado).toBe('CONCLUIDA');
    }
  });

  it('compensa sem cobrar quando a reserva expirou durante a interrupção', async () => {
    const c = await interromperSaga({ estado: 'COBRANDO', passoAtual: 'cobrarPedido' });
    const reservaExpirada = vi.spyOn(preparoContext, 'obterReserva').mockResolvedValue({
      ...c.reserva,
      expiraEm: new Date(Date.now() - 60_000).toISOString(),
    });
    const cobrar = vi.spyOn(pagamentoContext, 'cobrarPedido');

    await retomarSagasPendentes();
    reservaExpirada.mockRestore();

    const registro = await obterSagaPedido(c.correlationId);
    expect(registro?.estado).toBe('COMPENSADA');
    expect(registro?.motivo).toMatch(/expirad/i);
    expect(cobrar).not.toHaveBeenCalled();
    expect((await pagamentoContext.obterCarteira(c.usuarioId))?.perfil.saldo).toBe(100);
    expect((await pedidoContext.obterComanda(c.comanda.id))?.status).toBe('CANCELADO_COMPENSADO');
    expect((await preparoContext.obterReserva(c.comanda.id))?.estado).toBe('LIBERADA');
  });

  it('compensa quando o limite de três retomadas foi atingido', async () => {
    const c = await interromperSaga({
      estado: 'RESERVANDO',
      passoAtual: 'reservarPorcao',
      tentativas: 3,
    });
    const reservar = vi.spyOn(preparoContext, 'reservarPorcao');
    const cobrar = vi.spyOn(pagamentoContext, 'cobrarPedido');

    await retomarSagasPendentes();

    expect(reservar).not.toHaveBeenCalled();
    expect(cobrar).not.toHaveBeenCalled();
    const registro = await obterSagaPedido(c.correlationId);
    expect(registro?.estado).toBe('COMPENSADA');
    expect(registro?.motivo).toMatch(/tentativas/i);
    expect((await pagamentoContext.obterCarteira(c.usuarioId))?.perfil.saldo).toBe(100);
  });
});
