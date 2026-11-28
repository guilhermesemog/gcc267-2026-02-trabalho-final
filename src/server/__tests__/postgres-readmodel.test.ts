import { beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import {
  initReadModel,
  listarEventos,
  limparReadModel,
  obterMeusPedidos,
  obterPainelTurno,
  reconstruirReadModel,
} from '../readmodel/readModel';
import { executarFazerPedidoSaga, initSagaStore } from '../saga/fazerPedidoSaga';

const comBanco = Boolean(process.env.DATABASE_URL_PEDIDO);

describe.skipIf(!comBanco)('CQRS — integração PostgreSQL', () => {
  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
    await initSagaStore();
    await initReadModel();
  });

  it('consulta agregada e replay reconstruem a projeção no SQL', async () => {
    const id = `pg-cqrs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    await pagamentoContext.criarCarteiraUsuario({
      id,
      nome: 'Teste CQRS SQL',
      vinculo: 'Teste',
      unidade: 'RU',
    });
    await pagamentoContext.recarregarCarteira(id, 100);
    const futuro = new Date(Date.now() + 60 * 60 * 1000);
    const inicio = `${String(futuro.getHours()).padStart(2, '0')}:${String(
      futuro.getMinutes()
    ).padStart(2, '0')}`;
    const turno = await preparoContext.criarTurno({
      data: `${futuro.getFullYear()}-${String(futuro.getMonth() + 1).padStart(2, '0')}-${String(
        futuro.getDate()
      ).padStart(2, '0')}`,
      refeicao: 'almoço',
      inicio,
      fim: inicio,
      capacidade: 10,
    });

    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId: turno.id,
    });
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    await preparoContext.atualizarStatus(pedido.preparo.id, 'em_preparo');
    await preparoContext.atualizarStatus(pedido.preparo.id, 'pronto');

    const antes = await obterMeusPedidos(id);
    expect(antes).toHaveLength(1);
    expect(antes[0]).toMatchObject({
      pedidoId: pedido.comanda.id,
      statusPedido: 'CONFIRMADO',
      statusPagamento: 'APROVADO',
      statusPreparo: 'pronto',
    });
    expect((await obterPainelTurno(turno.id)).map((p) => p.pedidoId)).toContain(
      pedido.comanda.id
    );

    const totalEventos = (await listarEventos()).length;
    expect(totalEventos).toBeGreaterThanOrEqual(5);

    await limparReadModel();
    expect(await obterMeusPedidos(id)).toHaveLength(0);
    expect(await reconstruirReadModel()).toBe(totalEventos);
    expect(await obterMeusPedidos(id)).toEqual(antes);
  });
});
