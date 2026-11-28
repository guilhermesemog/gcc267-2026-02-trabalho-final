import { afterEach, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { obterMeusPedidosBff, obterPainelTurnoBff } from '../readmodel/bff';
import { circuitoPagamento, executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

// D7 — BFF degradado: aviso em vez de 500 quando Pagamento está indisponível.

async function usuarioComSaldo(saldo: number) {
  const id = `bff-resiliencia-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste BFF resiliência',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  if (saldo > 0) await pagamentoContext.recarregarCarteira(id, saldo);
  return id;
}

afterEach(async () => {
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
  circuitoPagamento.reset();
});

describe('BFF degradado', () => {
  it('saga compensa e BFF responde com aviso quando Pagamento está indisponível', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setSimulacaoIndisponibilidade(true);

    const saga = await executarFazerPedidoSaga({
      usuarioId,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
    });
    expect(saga.ok).toBe(false);
    expect((await pagamentoContext.obterCarteira(usuarioId))?.perfil.saldo).toBe(100);

    const resposta = await obterMeusPedidosBff(usuarioId);
    expect(resposta.degradado).toBe(true);
    expect(resposta.aviso).toMatch(/pagamento/i);
    expect(Array.isArray(resposta.pedidos)).toBe(true);
  });

  it('BFF degrada com circuito aberto mesmo após a flag de simulação ser restaurada', async () => {
    const usuarioId = await usuarioComSaldo(100);
    await pagamentoContext.setSimulacaoIndisponibilidade(true);
    const itens = [{ refeicaoId: 'ref-01', quantidade: 1 }];
    for (let i = 0; i < 5; i++) {
      await executarFazerPedidoSaga({ usuarioId, itens });
    }
    expect(circuitoPagamento.estado).toBe('open');
    await pagamentoContext.setSimulacaoIndisponibilidade(false);

    const resposta = await obterMeusPedidosBff(usuarioId);
    expect(resposta.degradado).toBe(true);
    expect(resposta.aviso).toMatch(/circuito|indispon/i);
  });

  it('sem falha, BFF responde não degradado', async () => {
    const usuarioId = await usuarioComSaldo(100);
    const resposta = await obterMeusPedidosBff(usuarioId);
    expect(resposta.degradado).toBe(false);
    expect(Array.isArray(await obterPainelTurnoBff('turno-inexistente').then((r) => r.pedidos))).toBe(
      true
    );
  });
});
