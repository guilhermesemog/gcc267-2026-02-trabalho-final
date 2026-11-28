import { afterEach, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { preparoContext } from '../contexts/preparo';
import { executarFazerPedidoSaga, listarExecucoesSaga } from '../saga/fazerPedidoSaga';

// SAGA reordenada (RF-18): Pedido → reserva no Preparo → Pagamento → fila da cozinha.

const usuarioComSaldo = async (saldo: number) => {
  const id = `saga-teste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste SAGA',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  if (saldo > 0) {
    await pagamentoContext.recarregarCarteira(id, saldo);
  }
  return id;
};

const itens = [{ refeicaoId: 'ref-01', quantidade: 1 }];

afterEach(async () => {
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
});

describe('executarFazerPedidoSaga — ordem com reserva de porção', () => {
  it('caminho feliz: reserva, cobra, confirma e envia à cozinha', async () => {
    const usuarioId = await usuarioComSaldo(100);

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.comanda.status).toBe('CONFIRMADO');
    expect(resultado.comanda.codigoRetirada).toBeTruthy();
    expect(resultado.preparo.codigoRetirada).toBe(resultado.comanda.codigoRetirada);
    expect(resultado.preparo.status).toBe('recebido');
    expect(resultado.execucao.statusFinal).toBe('CONCLUIDA');
    expect(resultado.execucao.etapas.map((e) => e.contexto)).toEqual([
      'Pedido',
      'Preparo',
      'Pagamento',
      'Preparo',
    ]);
    expect(resultado.execucao.etapas).toHaveLength(4);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(88.5);
    expect(
      (await preparoContext.listarFila()).some(
        (p) => p.codigoPedido === resultado.comanda.codigo
      )
    ).toBe(true);
  });

  it('reserva antes de cobrar e libera a reserva se o saldo for insuficiente', async () => {
    const usuarioId = await usuarioComSaldo(0);

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.codigoErro).toBe('SALDO_INSUFICIENTE');
    expect(resultado.comanda.status).toBe('CANCELADO_COMPENSADO');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect(resultado.execucao.etapas.map((e) => e.status)).toEqual([
      'SUCESSO',
      'SUCESSO',
      'FALHA',
      'COMPENSADO',
      'COMPENSADO',
    ]);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(0);
    expect(
      (await preparoContext.listarFila()).some(
        (p) => p.codigoPedido === resultado.comanda.codigo
      )
    ).toBe(false);
  });

  it('pagamento indisponível: estorna a reserva e cancela a comanda', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setSimulacaoIndisponibilidade(true);

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.codigoErro).toBe('SERVICO_INDISPONIVEL');
    expect(resultado.comanda.status).toBe('CANCELADO_COMPENSADO');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
  });

  it('sem vagas no turno: marca FALHOU, não cobra e não envia à cozinha', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const turno = await preparoContext.criarTurno({
      data: new Date().toISOString().slice(0, 10),
      refeicao: 'almoço',
      inicio: '13:00',
      fim: '13:30',
      capacidade: 1,
    });
    await preparoContext.reservarPorcao({
      pedidoId: `ocupa-${Date.now()}`,
      turnoId: turno.id,
      correlationId: 'CORR-OCUPA-TURNO',
    });

    const resultado = await executarFazerPedidoSaga({ usuarioId, itens, turnoId: turno.id });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.codigoErro).toBe('SEM_VAGAS');
    expect(resultado.comanda.status).toBe('FALHOU');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect(resultado.execucao.etapas.map((e) => e.contexto)).toEqual([
      'Pedido',
      'Preparo',
      'Pedido',
    ]);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
    expect(
      (await preparoContext.listarFila()).some(
        (p) => p.codigoPedido === resultado.comanda.codigo
      )
    ).toBe(false);
  });

  it('registra a execução na auditoria da SAGA', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const resultado = await executarFazerPedidoSaga({ usuarioId, itens });
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;

    const execucoes = await listarExecucoesSaga();
    expect(
      execucoes.some((e) => e.correlationId === resultado.execucao.correlationId)
    ).toBe(true);
  });
});
