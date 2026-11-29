import { beforeAll, describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';

// BR-07/ADR-015 — replay e snapshot também no PostgreSQL (npm run test:pg).

const comBanco = Boolean(process.env.DATABASE_URL_PAGAMENTO);

const criarUsuario = async () => {
  const id = `pg-es-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste Event Sourcing PG',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  return id;
};

describe.skipIf(!comBanco)('ADR-015 — event sourcing da carteira no PostgreSQL', () => {
  beforeAll(async () => {
    await pagamentoContext.init();
  });

  it('replica o saldo antes/depois do replay e regrava o snapshot', async () => {
    const id = await criarUsuario();
    for (let i = 1; i <= 10; i += 1) {
      await pagamentoContext.recarregarCarteira(id, 10);
    }
    const cobranca = await pagamentoContext.cobrarPedido({
      usuarioId: id,
      codigoPedido: `RU-PG-ES-${Date.now()}`,
      paymentAttemptId: 'TENT-PG-ES-REPLAY',
      valor: 7,
      correlationId: 'CORR-PG-ES-REPLAY',
    });
    expect(cobranca).toMatchObject({ ok: true, saldoApos: 93 });

    const antes = (await pagamentoContext.obterCarteira(id))!;
    const extratoAntes = antes.transacoes.map((t) => ({ id: t.id, saldoApos: t.saldoApos }));
    const eventosAntes = (await pagamentoContext.obterLedger(id)).map((e) => e.id);
    expect(antes.perfil.saldo).toBe(93);
    const estadoAntes = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estadoAntes?.eventosAposSnapshot).toBe(1);

    const replay = await pagamentoContext.reconstruirSaldoCarteira(id);
    expect(replay).toMatchObject({ usuarioId: id, saldo: 93, eventosReplayados: 11 });

    const depois = (await pagamentoContext.obterCarteira(id))!;
    expect(depois.perfil.saldo).toBe(antes.perfil.saldo);
    expect(depois.transacoes.map((t) => ({ id: t.id, saldoApos: t.saldoApos }))).toEqual(
      extratoAntes
    );
    expect((await pagamentoContext.obterLedger(id)).map((e) => e.id)).toEqual(eventosAntes);
    const estadoDepois = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estadoDepois).toMatchObject({
      saldoSnapshot: 93,
      eventosAposSnapshot: 0,
      totalEventos: 11,
      saldoDerivado: 93,
    });
    expect(estadoDepois?.snapshotEventoId).toBe(eventosAntes[eventosAntes.length - 1]);
  });

  it('compacta no décimo evento e mantém o extrato íntegro', async () => {
    const id = await criarUsuario();
    for (let i = 1; i <= 9; i += 1) {
      await pagamentoContext.recarregarCarteira(id, 5);
    }
    const estado9 = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estado9).toMatchObject({ eventosAposSnapshot: 9, saldoSnapshot: 0, saldoDerivado: 45 });

    await pagamentoContext.recarregarCarteira(id, 5);
    const estado10 = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    const eventos = await pagamentoContext.obterLedger(id);
    expect(estado10).toMatchObject({
      eventosAposSnapshot: 0,
      saldoSnapshot: 50,
      totalEventos: 10,
      saldoDerivado: 50,
    });
    expect(estado10?.snapshotEventoId).toBe(eventos[9].id);
    expect((await pagamentoContext.obterCarteira(id))?.transacoes).toHaveLength(10);
  });
});
