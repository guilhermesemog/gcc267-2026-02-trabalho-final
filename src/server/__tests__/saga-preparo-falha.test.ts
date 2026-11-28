import { afterEach, describe, expect, it, vi } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';

// Força a falha da etapa de Preparo para caracterizar a compensação dupla (estorno + cancelamento).
vi.mock('../contexts/preparo', async (importOriginal) => {
  const original = await importOriginal<typeof import('../contexts/preparo')>();
  return {
    ...original,
    preparoContext: {
      ...original.preparoContext,
      enfileirarPedido: vi.fn(async () => {
        throw new Error('Falha forçada na cozinha');
      }),
    },
  };
});

const { executarFazerPedidoSaga } = await import('../saga/fazerPedidoSaga');

afterEach(async () => {
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
});

describe('executarFazerPedidoSaga — falha no Preparo', () => {
  it('estorna o débito e cancela a comanda quando a cozinha falha', async () => {
    const usuarioId = `saga-falha-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await pagamentoContext.criarCarteiraUsuario({
      id: usuarioId,
      nome: 'Teste Falha Preparo',
      vinculo: 'Teste',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(usuarioId, 100);

    const resultado = await executarFazerPedidoSaga({
      usuarioId,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
    });

    expect(resultado.ok).toBe(false);
    if (resultado.ok) return;
    expect(resultado.comanda.status).toBe('CANCELADO_COMPENSADO');
    expect(resultado.execucao.statusFinal).toBe('COMPENSADA');
    expect(resultado.execucao.etapas).toHaveLength(7);
    expect(resultado.execucao.etapas.map((e) => e.contexto)).toEqual([
      'Pedido',
      'Preparo',
      'Pagamento',
      'Preparo',
      'Pagamento',
      'Preparo',
      'Pedido',
    ]);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);
  });
});
