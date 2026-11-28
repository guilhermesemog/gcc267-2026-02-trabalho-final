import { beforeAll, describe, expect, it } from 'vitest';
import { preparoContext } from '../contexts/preparo';
import { pedidoContext } from '../contexts/pedido';
import { pagamentoContext } from '../contexts/pagamento';

const comBanco = Boolean(process.env.DATABASE_URL_PREPARO);

describe.skipIf(!comBanco)('RF-17/RF-18 — reservas no PostgreSQL', () => {
  beforeAll(async () => {
    await Promise.all([
      pedidoContext.init(),
      pagamentoContext.init(),
      preparoContext.init(),
    ]);
  });

  it('reserva e libera vaga no SQL', async () => {
    const turno = await preparoContext.criarTurno({
      data: new Date().toISOString().slice(0, 10),
      refeicao: 'almoço',
      inicio: `14:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
      fim: '14:59',
      capacidade: 1,
    });
    const pedidoId = `pg-res-${Date.now()}`;

    const primeira = await preparoContext.reservarPorcao({
      pedidoId,
      turnoId: turno.id,
      correlationId: 'CORR-PG-RESERVA',
    });
    expect(primeira.ok).toBe(true);
    expect(
      (await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis
    ).toBe(0);

    expect(await preparoContext.liberarReserva(pedidoId)).toBe(true);
    expect(
      (await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis
    ).toBe(1);
  });

  it(
    '200 reservas concorrentes para 150 vagas nunca estouram a capacidade',
    async () => {
      const turno = await preparoContext.criarTurno({
        data: new Date().toISOString().slice(0, 10),
        refeicao: 'almoço',
        inicio: `15:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`,
        fim: '15:59',
        capacidade: 150,
      });
      const prefixo = `pg-conc-${Date.now()}`;

      const resultados = await Promise.all(
        Array.from({ length: 200 }, (_, i) =>
          preparoContext.reservarPorcao({
            pedidoId: `${prefixo}-${i}`,
            turnoId: turno.id,
            correlationId: `${prefixo}-CORR-${i}`,
          })
        )
      );

      const aprovadas = resultados.filter((r) => r.ok).length;
      const recusadas = resultados.filter((r) => !r.ok && r.codigoErro === 'SEM_VAGAS').length;
      expect(aprovadas).toBe(150);
      expect(recusadas).toBe(50);
      expect(
        (await preparoContext.listarTurnos()).find((t) => t.id === turno.id)?.vagasDisponiveis
      ).toBe(0);
    },
    60000
  );
});
