import { afterEach, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';

// RF-15 / RF-16 — escritos ANTES da implementação (vermelhos).
// A cobrança deve ser idempotente por (orderId, paymentAttemptId) e o ledger deve ser append-only.

const criarUsuario = async (saldoInicial: number) => {
  const id = `idem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste Idempotência',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  if (saldoInicial > 0) {
    await pagamentoContext.recarregarCarteira(id, saldoInicial);
  }
  return id;
};

const cobrar = (usuarioId: string, pedido: string, tentativa: string, valor: number) =>
  pagamentoContext.cobrarPedido({
    usuarioId,
    codigoPedido: pedido,
    paymentAttemptId: tentativa,
    valor,
    correlationId: `CORR-${pedido}`,
  });

afterEach(async () => {
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
});

describe('RF-15 — cobrança idempotente', () => {
  it('repetir a mesma tentativa não debita duas vezes', async () => {
    const id = await criarUsuario(100);

    const primeiro = await cobrar(id, 'RU-IDEMP-1', 'TENT-1', 30);
    const repetido = await cobrar(id, 'RU-IDEMP-1', 'TENT-1', 30);

    expect(primeiro).toMatchObject({ ok: true, saldoApos: 70 });
    expect(repetido).toMatchObject({ ok: true, saldoApos: 70, idempotente: true });
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(70);
    const debitos = (await pagamentoContext.obterCarteira(id))?.transacoes.filter(
      (t) => t.tipo === 'DEBITO_PEDIDO'
    );
    expect(debitos).toHaveLength(1);
  });

  it('tentativa diferente para o mesmo pedido gera nova cobrança', async () => {
    const id = await criarUsuario(100);

    await cobrar(id, 'RU-IDEMP-2', 'TENT-2A', 30);
    await cobrar(id, 'RU-IDEMP-2', 'TENT-2B', 30);

    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(40);
  });

  it('recusa repetida permanece idempotente mesmo após recarga', async () => {
    const id = await criarUsuario(10);

    const primeiro = await cobrar(id, 'RU-IDEMP-3', 'TENT-3', 50);
    await pagamentoContext.recarregarCarteira(id, 100);
    const repetido = await cobrar(id, 'RU-IDEMP-3', 'TENT-3', 50);

    expect(primeiro).toMatchObject({ ok: false, codigoErro: 'SALDO_INSUFICIENTE' });
    expect(repetido).toMatchObject({
      ok: false,
      codigoErro: 'SALDO_INSUFICIENTE',
      idempotente: true,
    });
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(110);
  });

  it('estornar duas vezes credita uma única vez', async () => {
    const id = await criarUsuario(100);
    await cobrar(id, 'RU-IDEMP-4', 'TENT-4', 30);

    const primeiro = await pagamentoContext.estornarCobranca({
      usuarioId: id,
      codigoPedido: 'RU-IDEMP-4',
      paymentAttemptId: 'TENT-4',
      valor: 30,
      correlationId: 'CORR-RU-IDEMP-4',
      motivo: 'teste',
    });
    const repetido = await pagamentoContext.estornarCobranca({
      usuarioId: id,
      codigoPedido: 'RU-IDEMP-4',
      paymentAttemptId: 'TENT-4',
      valor: 30,
      correlationId: 'CORR-RU-IDEMP-4',
      motivo: 'teste',
    });

    expect(primeiro).toBe(100);
    expect(repetido).toBe(100);
    const estornos = (await pagamentoContext.obterCarteira(id))?.transacoes.filter(
      (t) => t.tipo === 'ESTORNO_COMPENSACAO'
    );
    expect(estornos).toHaveLength(1);
  });
});

describe('RF-16 — ledger append-only', () => {
  it('registra crédito, débito e estorno na ordem em que ocorreram', async () => {
    const id = await criarUsuario(0);
    await pagamentoContext.recarregarCarteira(id, 100);
    await cobrar(id, 'RU-IDEMP-5', 'TENT-5', 30);
    await pagamentoContext.estornarCobranca({
      usuarioId: id,
      codigoPedido: 'RU-IDEMP-5',
      paymentAttemptId: 'TENT-5',
      valor: 30,
      correlationId: 'CORR-RU-IDEMP-5',
      motivo: 'teste',
    });

    const ledger = await pagamentoContext.obterLedger(id);
    expect(ledger.map((e) => e.tipo)).toEqual([
      'CREDITO_RECARREGADO',
      'DEBITO_EFETUADO',
      'ESTORNO_EFETUADO',
    ]);
    expect(ledger.map((e) => e.saldoApos)).toEqual([100, 70, 100]);
    expect(ledger[1].pedidoId).toBe('RU-IDEMP-5');
  });
});
