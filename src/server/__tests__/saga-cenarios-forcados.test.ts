import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErroTransiente, TimeoutError } from '../db/resiliencia';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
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
  listarSagasPendentes,
  obterSagaPedido,
} from '../saga/sagaPedidoStore';

// BR-05 / D5 — um teste forçado para cada um dos seis cenários do §5.4 da especificação.

const itens = [{ refeicaoId: 'ref-01', quantidade: 1 }];
const sufixo = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

async function usuarioComSaldo(saldo: number) {
  const id = `saga-cenario-${sufixo()}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste cenário forçado',
    vinculo: 'Discente · UFLA',
    unidade: 'RU',
  });
  if (saldo > 0) await pagamentoContext.recarregarCarteira(id, saldo);
  return id;
}

afterEach(async () => {
  vi.restoreAllMocks();
  circuitoPagamento.reset();
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
});

describe('D5 §5.4 — seis cenários de falha forçados', () => {
  it('cenário 1 — sem vagas no turno: pedido FALHOU, nada cobrado', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const turno = await preparoContext.criarTurno({
      data: new Date().toISOString().slice(0, 10),
      refeicao: 'almoço',
      inicio: `13:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
      fim: '13:59',
      capacidade: 1,
    });
    await preparoContext.reservarPorcao({
      pedidoId: `ocupa-${sufixo()}`,
      turnoId: turno.id,
      correlationId: `CORR-OCUPA-${sufixo()}`,
    });

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens, turnoId: turno.id });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.codigoErro).toBe('SEM_VAGAS');
    expect(resultado.comanda.status).toBe('FALHOU');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect((await obterSagaPedido(resultado.execucao.correlationId))?.estado).toBe('FALHOU');
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
    expect(
      (await preparoContext.listarFila()).some((p) => p.comandaId === resultado.comanda.id)
    ).toBe(false);
  });

  it('cenário 2 — pagamento recusado: libera reserva e cancela a comanda', async () => {
    const usuarioId = await usuarioComSaldo(0);

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.codigoErro).toBe('SALDO_INSUFICIENTE');
    expect(resultado.comanda.status).toBe('CANCELADO_COMPENSADO');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect((await obterSagaPedido(resultado.execucao.correlationId))?.estado).toBe('COMPENSADA');
    expect((await preparoContext.obterReserva(resultado.comanda.id))?.estado).toBe('LIBERADA');
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(0);
  });

  it('cenário 3 — timeout com retry idempotente; esgotadas as tentativas, compensa', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const cobrarOriginal = pagamentoContext.cobrarPedido.bind(pagamentoContext);
    let tentativas = 0;
    const timeout = vi.spyOn(pagamentoContext, 'cobrarPedido').mockImplementation(async (input) => {
      tentativas++;
      if (tentativas === 1) throw new TimeoutError('pagamento.cobrarPedido', 2_000);
      return cobrarOriginal(input);
    });

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado.ok).toBe(true);
    expect(tentativas).toBe(2);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(88.5);
    expect(
      (await pagamentoContext.obterLedger(usuarioId)).filter(
        (e) => e.tipo === 'DEBITO_EFETUADO'
      )
    ).toHaveLength(1);
    timeout.mockRestore();

    const usuarioEsgotado = await usuarioComSaldo(100);
    const persistente = vi
      .spyOn(pagamentoContext, 'cobrarPedido')
      .mockRejectedValue(new ErroTransiente('timeout persistente'));
    const esgotado = await executarFazerPedidoSaga({ usuarioId: usuarioEsgotado, itens });

    expect(persistente).toHaveBeenCalledTimes(3);
    expect(esgotado.ok).toBe(false);
    if (!esgotado.ok) {
      expect(esgotado.comanda.status).toBe('CANCELADO_COMPENSADO');
      expect((await obterSagaPedido(esgotado.execucao.correlationId))?.estado).toBe('COMPENSADA');
    }
    expect((await pagamentoContext.obterCarteira(usuarioEsgotado))?.perfil.saldo).toBe(100);
    expect(
      (await pagamentoContext.obterLedger(usuarioEsgotado)).filter(
        (e) => e.tipo === 'DEBITO_EFETUADO'
      )
    ).toHaveLength(0);
  });

  it('cenário 4 — cozinha cancela turno após pagamento: estorno e cancelamento', async () => {
    const usuarioId = await usuarioComSaldo(100);
    vi.spyOn(preparoContext, 'enfileirarPedido').mockRejectedValue(
      new Error('Turno cancelado pela cozinha após o pagamento')
    );

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.comanda.status).toBe('CANCELADO_COMPENSADO');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect(resultado.execucao.etapas.map((e) => e.contexto)).toEqual([
      'Pedido',
      'Preparo',
      'Pagamento',
      'Preparo',
      'Pagamento',
      'Preparo',
      'Pedido',
    ]);
    expect((await obterSagaPedido(resultado.execucao.correlationId))?.estado).toBe('COMPENSADA');
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
    expect((await preparoContext.obterReserva(resultado.comanda.id))?.estado).toBe('LIBERADA');
    expect(
      (await pagamentoContext.obterLedger(usuarioId))
        .map((e) => e.tipo)
        .filter((tipo) => tipo !== 'CREDITO_RECARREGADO')
        .sort()
    ).toEqual(['DEBITO_EFETUADO', 'ESTORNO_EFETUADO']);
  });

  it('cenário 5 — Pagamento fora com circuito aberto: saga AGUARDANDO e retomada compensa', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setSimulacaoIndisponibilidade(true);
    for (let i = 0; i < 5; i++) {
      const falha = await executarFazerPedidoSaga({ usuarioId, itens });
      expect(falha.ok).toBe(false);
    }
    expect(circuitoPagamento.estado).toBe('open');

    const cobrar = vi.spyOn(pagamentoContext, 'cobrarPedido');
    const bloqueada = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(bloqueada.ok).toBe(false);
    expect(cobrar).not.toHaveBeenCalled();

    const pendentes = await listarSagasPendentes();
    expect(pendentes).toHaveLength(1);
    const aguardando = pendentes[0];
    expect(aguardando.estado).toBe('AGUARDANDO');
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);

    await retomarSagasPendentes();

    const registro = await obterSagaPedido(aguardando.correlationId);
    expect(registro?.estado).toBe('COMPENSADA');
    expect(
      (await pedidoContext.obterComanda(aguardando.payload.dados.comanda.id))?.status
    ).toBe('CANCELADO_COMPENSADO');
    expect((await preparoContext.obterReserva(aguardando.payload.dados.comanda.id))?.estado).toBe(
      'LIBERADA'
    );
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
    expect(
      (await pagamentoContext.obterLedger(usuarioId)).filter((e) => e.tipo === 'DEBITO_EFETUADO')
    ).toHaveLength(0);
    expect(cobrar).not.toHaveBeenCalled();
  });

  it('cenário 6 — mensagem duplicada entregue duas vezes: efeito único', async () => {
    const correlationId = `SAGA-DUP-${sufixo()}`;
    const eventId = eventoIdSaga(correlationId, 'PagamentoAprovado');
    const mensagensAntes = await contarMensagensProcessadas();
    const evento = {
      eventId,
      eventType: 'PagamentoAprovado' as const,
      correlationId,
      aggregateId: `cmd-dup-${sufixo()}`,
      context: 'Pagamento' as const,
      payload: { valor: 11.5 },
    };

    await publicarEvento(evento);
    await publicarEvento(evento);

    expect((await listarEventos()).filter((e) => e.eventId === eventId)).toHaveLength(1);
    expect(await contarMensagensProcessadas()).toBe(mensagensAntes + 1);
    expect(await contarOutboxPorEvento(eventId)).toBe(1);
  });
});
