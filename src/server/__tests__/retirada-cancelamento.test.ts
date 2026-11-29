import { afterEach, describe, expect, it, vi } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';
import { preparoContext } from '../contexts/preparo';
import { executarFazerPedidoSaga } from '../saga/fazerPedidoSaga';
import { executarCancelarPedidoSaga } from '../saga/cancelarPedidoSaga';

// RF-08 / RF-10 / RF-20 — escritos ANTES da implementação (vermelhos).

const criarUsuario = async () => {
  const id = `ret-teste-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste Retirada',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  await pagamentoContext.recarregarCarteira(id, 100);
  return id;
};

const fazerPedido = async (usuarioId: string) => {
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
  return executarFazerPedidoSaga({
    usuarioId,
    itens: [{ refeicaoId: 'ref-01', quantidade: 1 }],
    turnoId: turno.id,
  });
};

afterEach(async () => {
  await pagamentoContext.setSimulacaoIndisponibilidade(false);
  vi.useRealTimers();
});

describe('RF-10 / RF-20 — código de retirada', () => {
  it('gera código único e permite retirar uma única vez', async () => {
    const id = await criarUsuario();
    const pedido = await fazerPedido(id);
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    const codigo = pedido.comanda.codigoRetirada;
    expect(codigo).toBeTruthy();

    await preparoContext.atualizarStatus(pedido.preparo.id, 'em_preparo');
    await preparoContext.atualizarStatus(pedido.preparo.id, 'pronto');

    const retirado = await preparoContext.retirarPorCodigo(codigo!);
    expect(retirado.status).toBe('retirado');

    await expect(preparoContext.retirarPorCodigo(codigo!)).rejects.toMatchObject({
      code: 'RETIRADA_DUPLICADA',
      status: 409,
    });
  });

  it('recusa código inexistente', async () => {
    await expect(preparoContext.retirarPorCodigo('CODIGO-QUE-NAO-EXISTE')).rejects.toMatchObject({
      code: 'CODIGO_INVALIDO',
      status: 404,
    });
  });

  it('recusa retirada antes de estar pronto', async () => {
    const id = await criarUsuario();
    const pedido = await fazerPedido(id);
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    await expect(preparoContext.retirarPorCodigo(pedido.comanda.codigoRetirada!)).rejects.toMatchObject({
      code: 'RETIRADA_PREMATURA',
      status: 409,
    });
  });
});

describe('RF-08 — cancelamento pelo comensal', () => {
  it('estorna, libera a reserva e cancela a comanda', async () => {
    const id = await criarUsuario();
    const pedido = await fazerPedido(id);
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    const cancelado = await executarCancelarPedidoSaga({
      comandaId: pedido.comanda.id,
      usuarioId: id,
    });

    expect(cancelado.ok).toBe(true);
    expect(cancelado.comanda.status).toBe('CANCELADO_USUARIO');
    expect(cancelado.estornado).toBe(true);
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(100);
    expect(await preparoContext.obterReserva(pedido.comanda.id)).toMatchObject({
      estado: 'LIBERADA',
    });
  });

  it('cancelamento repetido não estorna duas vezes', async () => {
    const id = await criarUsuario();
    const pedido = await fazerPedido(id);
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    const primeiro = await executarCancelarPedidoSaga({
      comandaId: pedido.comanda.id,
      usuarioId: id,
    });
    const segundo = await executarCancelarPedidoSaga({
      comandaId: pedido.comanda.id,
      usuarioId: id,
    });

    expect(primeiro.estornado).toBe(true);
    expect(segundo.estornado).toBe(false);
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(100);
  });

  it('recusa cancelamento de outro usuário', async () => {
    const id = await criarUsuario();
    const pedido = await fazerPedido(id);
    expect(pedido.ok).toBe(true);
    if (!pedido.ok) return;

    await expect(
      executarCancelarPedidoSaga({ comandaId: pedido.comanda.id, usuarioId: 'outro-usuario' })
    ).rejects.toMatchObject({ code: 'ACESSO_NEGADO', status: 403 });
  });

  it('respeita o prazo mínimo antes do turno', async () => {
    // O cardápio seed usa a data real na inicialização: congele o relógio no mesmo dia,
    // para que o teste não dependa da data em que a suíte é executada (BR-02).
    const hoje = new Date().toISOString().slice(0, 10);
    vi.useFakeTimers();
    const agora = new Date(`${hoje}T12:00:00.000Z`);
    vi.setSystemTime(agora);
    const inicioTurno = new Date(agora.getTime() + 10 * 60 * 1000);
    const inicio = `${String(inicioTurno.getHours()).padStart(2, '0')}:${String(inicioTurno.getMinutes()).padStart(2, '0')}`;
    const id = await criarUsuario();
    const turno = await preparoContext.criarTurno({
      data: hoje,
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

    await expect(
      executarCancelarPedidoSaga({ comandaId: pedido.comanda.id, usuarioId: id })
    ).rejects.toMatchObject({ code: 'PRAZO_CANCELAMENTO', status: 409 });
  });
});
