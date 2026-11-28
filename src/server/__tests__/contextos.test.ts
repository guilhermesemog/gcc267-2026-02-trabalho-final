import { afterEach, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';

// Testes de caracterização: descrevem o comportamento atual antes de qualquer mudança de regra.
// Sem DATABASE_URL definida, os contextos usam o fallback em memória.

const usuarioUnico = () => `teste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

afterEach(async () => {
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
});

describe('pedidoContext.montarItensComanda', () => {
  it('calcula subtotal e total com os preços atuais do cardápio', async () => {
    const { itens, total } = await pedidoContext.montarItensComanda([
      { refeicaoId: 'ref-01', quantidade: 2 },
    ]);

    expect(itens).toHaveLength(1);
    expect(itens[0].precoUnitario).toBe(11.5);
    expect(itens[0].subtotal).toBe(23);
    expect(total).toBe(23);
  });

  it('rejeita quantidade fora da faixa permitida', async () => {
    await expect(
      pedidoContext.montarItensComanda([{ refeicaoId: 'ref-01', quantidade: 0 }])
    ).rejects.toMatchObject({ code: 'QUANTIDADE_INVALIDA', status: 400 });
  });

  it('rejeita item removido do cardápio', async () => {
    await expect(
      pedidoContext.montarItensComanda([{ refeicaoId: 'inexistente', quantidade: 1 }])
    ).rejects.toMatchObject({ code: 'ITEM_REMOVIDO', status: 409 });
  });

  it('rejeita item indisponível sem alterar o cardápio', async () => {
    const original = await pedidoContext.obterRefeicao('ref-05');
    expect(original?.disponivel).toBe(true);
    try {
      await pedidoContext.alternarDisponibilidade('ref-05');
      await expect(
        pedidoContext.montarItensComanda([{ refeicaoId: 'ref-05', quantidade: 1 }])
      ).rejects.toMatchObject({ code: 'ITEM_INDISPONIVEL', status: 409 });
    } finally {
      await pedidoContext.alternarDisponibilidade('ref-05');
    }
    expect((await pedidoContext.obterRefeicao('ref-05'))?.disponivel).toBe(true);
  });
});

describe('pagamentoContext — carteira e cobrança', () => {
  it('recarrega, debita e estorna preservando o saldo e o extrato', async () => {
    const id = usuarioUnico();
    await pagamentoContext.criarCarteiraUsuario({
      id,
      nome: 'Teste Carteira',
      vinculo: 'Teste',
      unidade: 'RU',
    });

    await pagamentoContext.recarregarCarteira(id, 100);
    const cobranca = await pagamentoContext.cobrarPedido({
      usuarioId: id,
      codigoPedido: 'RU-TESTE-1',
      paymentAttemptId: 'TENTATIVA-TESTE-1',
      valor: 30,
      correlationId: 'SAGA-TESTE-1',
    });
    expect(cobranca).toMatchObject({ ok: true, saldoApos: 70 });

    const saldoAposEstorno = await pagamentoContext.estornarCobranca({
      usuarioId: id,
      codigoPedido: 'RU-TESTE-1',
      paymentAttemptId: 'TENTATIVA-TESTE-1',
      valor: 30,
      correlationId: 'SAGA-TESTE-1',
      motivo: 'teste',
    });
    expect(saldoAposEstorno).toBe(100);

    const carteira = await pagamentoContext.obterCarteira(id);
    expect(carteira?.perfil.saldo).toBe(100);
    expect(carteira?.transacoes.map((t) => t.tipo)).toEqual(
      expect.arrayContaining(['RECARGA', 'DEBITO_PEDIDO', 'ESTORNO_COMPENSACAO'])
    );
  });

  it('recusa débito por saldo insuficiente sem alterar o saldo', async () => {
    const id = usuarioUnico();
    await pagamentoContext.criarCarteiraUsuario({
      id,
      nome: 'Teste Saldo',
      vinculo: 'Teste',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(id, 10);

    const cobranca = await pagamentoContext.cobrarPedido({
      usuarioId: id,
      codigoPedido: 'RU-TESTE-2',
      paymentAttemptId: 'TENTATIVA-TESTE-2',
      valor: 20,
      correlationId: 'SAGA-TESTE-2',
    });
    expect(cobranca).toMatchObject({ ok: false, codigoErro: 'SALDO_INSUFICIENTE' });
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(10);
  });

  it('recusa débito quando o serviço está indisponível', async () => {
    const id = usuarioUnico();
    await pagamentoContext.criarCarteiraUsuario({
      id,
      nome: 'Teste Indisponível',
      vinculo: 'Teste',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(id, 50);
    await pagamentoContext.setSimulacaoIndisponibilidade(true);

    const cobranca = await pagamentoContext.cobrarPedido({
      usuarioId: id,
      codigoPedido: 'RU-TESTE-3',
      paymentAttemptId: 'TENTATIVA-TESTE-3',
      valor: 10,
      correlationId: 'SAGA-TESTE-3',
    });
    expect(cobranca).toMatchObject({ ok: false, codigoErro: 'SERVICO_INDISPONIVEL' });
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(50);
  });
});

describe('preparoContext — fila e transições de status', () => {
  it('avança o pedido recebido → em_preparo → pronto → retirado', async () => {
    const codigoPedido = `RU-${Date.now()}`;
    const item = await preparoContext.enfileirarPedido({
      codigoPedido,
      comandaId: 'cmd-teste',
      usuarioId: 'usuario-teste',
      usuarioNome: 'Teste',
      itens: [
        {
          refeicaoId: 'ref-01',
          nome: 'Prato Tradicional do Dia',
          quantidade: 1,
          precoUnitario: 11.5,
          subtotal: 11.5,
        },
      ],
      correlationId: 'SAGA-TESTE-PREPARO',
    });
    expect(item.status).toBe('recebido');

    expect((await preparoContext.atualizarStatus(item.id, 'em_preparo')).status).toBe(
      'em_preparo'
    );
    expect((await preparoContext.atualizarStatus(item.id, 'pronto')).status).toBe('pronto');
    expect((await preparoContext.atualizarStatus(item.id, 'retirado')).status).toBe('retirado');
  });

  it('rejeita transição inválida de status', async () => {
    const item = await preparoContext.enfileirarPedido({
      codigoPedido: `RU-${Date.now()}-INVALIDO`,
      comandaId: 'cmd-teste-invalido',
      usuarioId: 'usuario-teste',
      usuarioNome: 'Teste',
      itens: [],
      correlationId: 'SAGA-TESTE-PREPARO-INVALIDO',
    });
    await expect(preparoContext.atualizarStatus(item.id, 'pronto')).rejects.toMatchObject({
      code: 'TRANSICAO_INVALIDA',
      status: 409,
    });
  });

  it('rejeita atualização de pedido inexistente', async () => {
    await expect(
      preparoContext.atualizarStatus('prep-inexistente', 'em_preparo')
    ).rejects.toMatchObject({ code: 'PEDIDO_NAO_ENCONTRADO', status: 404 });
  });
});
