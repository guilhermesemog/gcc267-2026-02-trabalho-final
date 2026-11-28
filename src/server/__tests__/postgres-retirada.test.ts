import { beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { pedidoContext } from '../contexts/pedido';
import { preparoContext } from '../contexts/preparo';
import { executarFazerPedidoSaga, initSagaStore } from '../saga/fazerPedidoSaga';
import { executarCancelarPedidoSaga } from '../saga/cancelarPedidoSaga';

const comBanco = Boolean(process.env.DATABASE_URL_PEDIDO);

const criarUsuario = async () => {
  const id = `pg-ret-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste Retirada SQL',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  await pagamentoContext.recarregarCarteira(id, 100);
  return id;
};

describe.skipIf(!comBanco)('RF-08/RF-10/RF-20 — integração PostgreSQL', () => {
  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
    await initSagaStore();
  });

  it('persiste o código de retirada e bloqueia retirada duplicada', async () => {
    const id = await criarUsuario();
    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
    });
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    const codigo = pedido.comanda.codigoRetirada;
    expect(codigo).toMatch(/^RET-[0-9A-F]{8}$/);
    expect(pedido.preparo.codigoRetirada).toBe(codigo);

    await preparoContext.atualizarStatus(pedido.preparo.id, 'em_preparo');
    await preparoContext.atualizarStatus(pedido.preparo.id, 'pronto');
    expect((await preparoContext.retirarPorCodigo(codigo!)).status).toBe('retirado');
    await expect(preparoContext.retirarPorCodigo(codigo!)).rejects.toMatchObject({
      code: 'RETIRADA_DUPLICADA',
    });
  });

  it('cancela com estorno e liberação da reserva no SQL', async () => {
    const id = await criarUsuario();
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
      capacidade: 5,
    });
    const pedido = await executarFazerPedidoSaga({
      usuarioId: id,
      itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
      turnoId: turno.id,
    });
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    const cancelado = await executarCancelarPedidoSaga({
      comandaId: pedido.comanda.id,
      usuarioId: id,
    });
    expect(cancelado.comanda.status).toBe('CANCELADO_USUARIO');
    expect(cancelado.estornado).toBe(true);
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(100);
    expect(await preparoContext.obterReserva(pedido.comanda.id)).toMatchObject({
      estado: 'LIBERADA',
    });
  });
});
