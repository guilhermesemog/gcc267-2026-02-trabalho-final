import { describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { preparoContext } from '../contexts/preparo';
import {
  listarEventos,
  limparReadModel,
  obterMeusPedidos,
  obterPainelTurno,
  reconstruirReadModel,
} from '../readmodel/readModel';
import { executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';

// RF-21 / RF-22 — escritos ANTES da implementação (vermelhos).
// Uma única consulta devolve pedido + pagamento + preparo; o model é reconstruível por replay.

const criarCenario = async (saldo: number) => {
  const id = `cqrs-teste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste CQRS',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  if (saldo > 0) await pagamentoContext.recarregarCarteira(id, saldo);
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
  return { id, turnoId: turno.id };
};

describe('read model CQRS', () => {
  it('devolve em uma consulta dados dos três contextos', async () => {
    const { id, turnoId } = await criarCenario(100);
    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId,
    });
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    const meus = await obterMeusPedidos(id);
    expect(meus).toHaveLength(1);
    expect(meus[0]).toMatchObject({
      pedidoId: pedido.comanda.id,
      codigo: pedido.comanda.codigo,
      statusPedido: 'CONFIRMADO',
      statusPagamento: 'APROVADO',
      statusPreparo: 'reservado',
      codigoRetirada: pedido.comanda.codigoRetirada,
      valor: pedido.comanda.total,
      turnoId,
    });

    const painel = await obterPainelTurno(turnoId);
    expect(painel.map((p) => p.pedidoId)).toContain(pedido.comanda.id);
  });

  it('atualiza o status de preparo a partir dos eventos da cozinha', async () => {
    const { id, turnoId } = await criarCenario(100);
    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId,
    });
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    await preparoContext.atualizarStatus(pedido.preparo.id, 'em_preparo');
    await preparoContext.atualizarStatus(pedido.preparo.id, 'pronto');
    await preparoContext.retirarPorCodigo(pedido.comanda.codigoRetirada!);

    const consulta = (await obterMeusPedidos(id)).find(
      (p) => p.pedidoId === pedido.comanda.id
    );
    expect(consulta?.statusPreparo).toBe('retirado');
  });

  it('registra compensação e recusa no read model', async () => {
    const { id, turnoId } = await criarCenario(0);
    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId,
    });
    expect(pedido.ok).toBe(false);
    if (pedido.ok) return;

    const consulta = (await obterMeusPedidos(id)).find(
      (p) => p.pedidoId === pedido.comanda.id
    );
    expect(consulta).toMatchObject({
      statusPedido: 'CANCELADO',
      statusPagamento: 'RECUSADO',
      statusPreparo: 'liberado',
    });
  });

  it('reconstrói o read model por replay dos eventos', async () => {
    const { id, turnoId } = await criarCenario(100);
    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId,
    });
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;
    await preparoContext.atualizarStatus(pedido.preparo.id, 'em_preparo');

    const antes = await obterMeusPedidos(id);
    const quantidadeEventos = (await listarEventos()).length;
    expect(quantidadeEventos).toBeGreaterThan(0);

    await limparReadModel();
    expect(await obterMeusPedidos(id)).toHaveLength(0);

    const processados = await reconstruirReadModel();
    expect(processados).toBe(quantidadeEventos);
    expect(await obterMeusPedidos(id)).toEqual(antes);
  });
});
