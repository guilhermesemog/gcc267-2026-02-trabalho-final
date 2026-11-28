import { afterEach, describe, expect, it, vi } from 'vitest';
import { preparoContext } from '../contexts/preparo';

// RF-17 / RF-18 — escritos ANTES da implementação (vermelhos).
// Turnos com capacidade, reserva com expiração e liberação para compensação.

const criarTurno = (capacidade: number) =>
  preparoContext.criarTurno({
    data: new Date().toISOString().slice(0, 10),
    refeicao: 'almoço',
    inicio: `12:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
    fim: '13:00',
    capacidade,
  });

afterEach(() => {
  vi.useRealTimers();
});

describe('turnos e reservas de porção', () => {
  it('expõe o turno inicial com suas vagas disponíveis', async () => {
    const turnos = await preparoContext.listarTurnos();
    expect(turnos.length).toBeGreaterThanOrEqual(1);
    expect(turnos[0].capacidade).toBeGreaterThan(0);
    expect(turnos[0].vagasDisponiveis).toBe(turnos[0].capacidade);
  });

  it('reserva uma porção, é idempotente por pedido e libera a vaga na compensação', async () => {
    const turno = await criarTurno(2);
    const pedidoId = `pedido-reserva-${Date.now()}`;

    const primeira = await preparoContext.reservarPorcao({
      pedidoId,
      turnoId: turno.id,
      correlationId: 'CORR-RESERVA-1',
    });
    expect(primeira.ok).toBe(true);
    if (!primeira.ok) return;

    const repetida = await preparoContext.reservarPorcao({
      pedidoId,
      turnoId: turno.id,
      correlationId: 'CORR-RESERVA-1',
    });
    expect(repetida).toEqual(primeira);

    const comReserva = (await preparoContext.listarTurnos()).find((t) => t.id === turno.id);
    expect(comReserva?.vagasDisponiveis).toBe(1);

    expect(await preparoContext.liberarReserva(pedidoId)).toBe(true);
    const aposLiberar = (await preparoContext.listarTurnos()).find((t) => t.id === turno.id);
    expect(aposLiberar?.vagasDisponiveis).toBe(2);
  });

  it('recusa reserva quando o turno esgota a capacidade', async () => {
    const turno = await criarTurno(1);
    const primeiro = await preparoContext.reservarPorcao({
      pedidoId: `pedido-${Date.now()}-a`,
      turnoId: turno.id,
      correlationId: 'CORR-RESERVA-2A',
    });
    expect(primeiro.ok).toBe(true);

    const segundo = await preparoContext.reservarPorcao({
      pedidoId: `pedido-${Date.now()}-b`,
      turnoId: turno.id,
      correlationId: 'CORR-RESERVA-2B',
    });
    expect(segundo).toMatchObject({ ok: false, codigoErro: 'SEM_VAGAS' });
  });

  it('nunca estoura a capacidade sob reservas concorrentes', async () => {
    const turno = await criarTurno(2);
    const resultados = await Promise.all(
      [1, 2, 3, 4, 5].map((i) =>
        preparoContext.reservarPorcao({
          pedidoId: `concorrente-${Date.now()}-${i}`,
          turnoId: turno.id,
          correlationId: `CORR-CONC-${i}`,
        })
      )
    );

    expect(resultados.filter((r) => r.ok)).toHaveLength(2);
    expect((await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis).toBe(0);
  });

  it('libera automaticamente reservas não pagas após a expiração', async () => {
    const agora = new Date('2026-11-28T12:00:00.000Z').getTime();
    vi.useFakeTimers();
    vi.setSystemTime(agora);

    const turno = await criarTurno(1);
    await preparoContext.reservarPorcao({
      pedidoId: `expirado-${Date.now()}`,
      turnoId: turno.id,
      correlationId: 'CORR-RESERVA-3',
    });
    expect((await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis).toBe(0);

    vi.setSystemTime(agora + 11 * 60 * 1000);
    expect((await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis).toBe(1);
  });
});
