import { describe, expect, it } from 'vitest';
import { pagamentoContext } from '../contexts/pagamento';

// BR-07 / ADR-015 — escritos ANTES da implementação (vermelhos).
// O saldo da carteira é derivado do ledger (event store) sobre um snapshot periódico.

const criarUsuario = async () => {
  const id = `es-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  await pagamentoContext.criarCarteiraUsuario({
    id,
    nome: 'Teste Event Sourcing',
    vinculo: 'Teste',
    unidade: 'RU',
  });
  return id;
};

const cobrar = (usuarioId: string, indice: number, valor: number) =>
  pagamentoContext.cobrarPedido({
    usuarioId,
    codigoPedido: `RU-ES-${indice}`,
    paymentAttemptId: `TENT-ES-${indice}`,
    valor,
    correlationId: `CORR-ES-${indice}`,
  });

describe('ADR-015 — saldo derivado do ledger com snapshot', () => {
  it('deriva o saldo de snapshot + eventos posteriores antes da compactação', async () => {
    const id = await criarUsuario();
    for (let i = 1; i <= 9; i += 1) {
      await pagamentoContext.recarregarCarteira(id, 10);
    }

    const estado = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estado).toMatchObject({
      usuarioId: id,
      saldoSnapshot: 0,
      eventosAposSnapshot: 9,
      totalEventos: 9,
      saldoDerivado: 90,
    });
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(90);
  });

  it('compacta exatamente após 10 eventos e volta a 10 após os próximos', async () => {
    const id = await criarUsuario();
    for (let i = 1; i <= 10; i += 1) {
      await pagamentoContext.recarregarCarteira(id, 10);
    }

    const ledgerDez = await pagamentoContext.obterLedger(id);
    const estado10 = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estado10).toMatchObject({
      saldoSnapshot: 100,
      eventosAposSnapshot: 0,
      totalEventos: 10,
      saldoDerivado: 100,
    });
    expect(estado10?.snapshotEventoId).toBe(ledgerDez[9].id);

    for (let i = 1; i <= 9; i += 1) {
      expect(await cobrar(id, i, 5)).toMatchObject({ ok: true, saldoApos: 100 - i * 5 });
    }
    const estado19 = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estado19?.snapshotEventoId).toBe(ledgerDez[9].id);
    expect(estado19?.eventosAposSnapshot).toBe(9);
    expect(estado19?.saldoDerivado).toBe(55);

    expect(await cobrar(id, 10, 5)).toMatchObject({ ok: true, saldoApos: 50 });
    const estado20 = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    const ledgerVinte = await pagamentoContext.obterLedger(id);
    expect(estado20).toMatchObject({
      saldoSnapshot: 50,
      eventosAposSnapshot: 0,
      totalEventos: 20,
      saldoDerivado: 50,
    });
    expect(estado20?.snapshotEventoId).toBe(ledgerVinte[19].id);
  });

  it('reconstrói o saldo do zero por replay sem apagar extrato nem eventos', async () => {
    const id = await criarUsuario();
    for (let i = 1; i <= 10; i += 1) {
      await pagamentoContext.recarregarCarteira(id, 10);
    }
    for (let i = 11; i <= 13; i += 1) {
      await cobrar(id, i, 5);
    }

    const antes = (await pagamentoContext.obterCarteira(id))!;
    const extratoAntes = antes.transacoes.map((t) => ({
      id: t.id,
      tipo: t.tipo,
      saldoApos: t.saldoApos,
    }));
    const ledgerAntes = (await pagamentoContext.obterLedger(id)).map((e) => e.id);
    expect(antes.perfil.saldo).toBe(85);

    const resultado = await pagamentoContext.reconstruirSaldoCarteira(id);
    expect(resultado).toMatchObject({
      usuarioId: id,
      saldo: 85,
      eventosReplayados: 13,
    });

    const depois = (await pagamentoContext.obterCarteira(id))!;
    expect(depois.perfil.saldo).toBe(antes.perfil.saldo);
    expect(depois.transacoes.map((t) => ({ id: t.id, tipo: t.tipo, saldoApos: t.saldoApos }))).toEqual(
      extratoAntes
    );
    expect((await pagamentoContext.obterLedger(id)).map((e) => e.id)).toEqual(ledgerAntes);
    const estado = await pagamentoContext.obterEstadoSnapshotCarteira(id);
    expect(estado).toMatchObject({
      saldoSnapshot: 85,
      eventosAposSnapshot: 0,
      saldoDerivado: 85,
    });
    expect(estado?.snapshotEventoId).toBe(ledgerAntes[ledgerAntes.length - 1]);
  });

  it('mantém cobrança e estorno idempotentes sem novos eventos no ledger', async () => {
    const id = await criarUsuario();
    await pagamentoContext.recarregarCarteira(id, 100);

    const args = {
      usuarioId: id,
      codigoPedido: 'RU-ES-IDEMP',
      paymentAttemptId: 'TENT-ES-IDEMP',
      valor: 30,
      correlationId: 'CORR-ES-IDEMP',
    };
    expect(await pagamentoContext.cobrarPedido(args)).toMatchObject({ ok: true, saldoApos: 70 });
    expect(await pagamentoContext.cobrarPedido(args)).toMatchObject({
      ok: true,
      saldoApos: 70,
      idempotente: true,
    });
    const estorno = { ...args, motivo: 'teste' };
    expect(await pagamentoContext.estornarCobranca(estorno)).toBe(100);
    expect(await pagamentoContext.estornarCobranca(estorno)).toBe(100);

    expect((await pagamentoContext.obterLedger(id)).map((e) => e.tipo)).toEqual([
      'CREDITO_RECARREGADO',
      'DEBITO_EFETUADO',
      'ESTORNO_EFETUADO',
    ]);
    expect((await pagamentoContext.obterCarteira(id))?.perfil.saldo).toBe(100);
  });

  it('rejeita replay de carteira inexistente', async () => {
    await expect(
      pagamentoContext.reconstruirSaldoCarteira('es-inexistente')
    ).rejects.toMatchObject({ status: 404, code: 'CARTEIRA_NAO_ENCONTRADA' });
  });
});
