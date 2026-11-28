import { beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { initSagaStore } from '../saga/fazerPedidoSaga';

// Integração real contra os PostgreSQL do docker compose.
// Executar com: DATABASE_URL_PEDIDO=... DATABASE_URL_PAGAMENTO=... DATABASE_URL_PREPARO=... npm run test:pg
const comBanco = Boolean(process.env.DATABASE_URL_PAGAMENTO);

const criarCarteira = async (saldo: number) => {
  const id = `pg-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste PostgreSQL',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  if (saldo > 0) {
    await pagamentoContext.recarregarCarteira(id, saldo);
  }
  return id;
};

describe.skipIf(!comBanco)('RF-15/RF-16 — integração PostgreSQL', () => {
  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
    await initSagaStore();
    await pagamentoContext.setSimulacaoIndisponibilidade(false);
  });

  it('cobrança repetida e estorno repetido gravam uma única vez no SQL', async () => {
    const id = await criarCarteira(100);
    const pedido = `RU-PG-${Date.now()}`;
    const args = {
      usuarioId: id,
      codigoPedido: pedido,
      paymentAttemptId: 'TENTATIVA-PG-TESTE',
      valor: 30,
      correlationId: 'CORR-PG-TESTE',
    };

    const primeiro = await pagamentoContext.cobrarPedido(args);
    const repetido = await pagamentoContext.cobrarPedido(args);
    expect(primeiro).toMatchObject({ ok: true, saldoApos: 70 });
    expect(repetido).toMatchObject({ ok: true, saldoApos: 70, idempotente: true });

    const estorno1 = await pagamentoContext.estornarCobranca({ ...args, motivo: 'teste' });
    const estorno2 = await pagamentoContext.estornarCobranca({ ...args, motivo: 'teste' });
    expect(estorno1).toBe(100);
    expect(estorno2).toBe(100);

    const carteira = await pagamentoContext.obterCarteira(id);
    expect(carteira?.perfil.saldo).toBe(100);
    expect(carteira!.transacoes.filter((t) => t.descricao.includes(pedido))).toHaveLength(2);

    const ledger = await pagamentoContext.obterLedger(id);
    expect(ledger.filter((e) => e.pedidoId === pedido).map((e) => e.tipo)).toEqual([
      'DEBITO_EFETUADO',
      'ESTORNO_EFETUADO',
    ]);
  });

  it('cobranças concorrentes com a mesma chave debitam uma única vez', async () => {
    const id = await criarCarteira(50);
    const pedido = `RU-PG-CONC-${Date.now()}`;
    const resultados = await Promise.all(
      [1, 2, 3].map(() =>
        pagamentoContext.cobrarPedido({
          usuarioId: id,
          codigoPedido: pedido,
          paymentAttemptId: 'TENTATIVA-PG-CONCORRENTE',
          valor: 5,
          correlationId: 'CORR-PG-CONCORRENTE',
        })
      )
    );

    expect(resultados.every((r) => r.ok && r.saldoApos === 45)).toBe(true);
    const carteira = await pagamentoContext.obterCarteira(id);
    expect(carteira?.perfil.saldo).toBe(45);
    expect(carteira!.transacoes.filter((t) => t.tipo === 'DEBITO_PEDIDO')).toHaveLength(1);
  });
});
