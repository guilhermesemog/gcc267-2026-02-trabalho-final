import { beforeAll, describe, expect, it } from 'vitest';
import { InMemoryBus, setBus, usarBusEmMemoria } from '../readmodel/bus';
import { initMessaging } from '../readmodel/messaging';
import { contarOutboxPorEvento, drenarOutbox } from '../readmodel/outbox';
import { getContextPool } from '../db/pools';
import { initReadModel, listarEventos, publicarEvento } from '../readmodel/readModel';

const comBanco = Boolean(process.env.DATABASE_URL_PEDIDO);

/** Integração real com o PostgreSQL do Pedido; o broker continua simulado (InMemoryBus). */
describe.skipIf(!comBanco)('BR-01 — outbox transacional no PostgreSQL', () => {
  beforeAll(async () => {
    await initReadModel();
  });

  it('grava o evento na mesma transação do agregado (rollback não deixa resíduo)', async () => {
    const pool = getContextPool('pedido')!;
    const eventId = `outbox-tx-rollback-${Date.now()}`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await publicarEvento(
        {
          eventId,
          eventType: 'PedidoCriado',
          correlationId: 'SAGA-OUTBOX-TX',
          aggregateId: `agg-${eventId}`,
          context: 'Pedido',
          payload: { codigo: 'RU-ROLLBACK', usuarioId: 'usuario-outbox-tx', valor: 1 },
        },
        client
      );
      // A linha ainda não foi commitada: só a própria transação a enxerga.
      const naTransacao = await client.query<{ total: number }>(
        'SELECT COUNT(*)::int AS total FROM outbox WHERE event_id = $1',
        [eventId]
      );
      expect(Number(naTransacao.rows[0].total)).toBe(1);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
    expect(await contarOutboxPorEvento(eventId)).toBe(0);
  });

  it('com o broker fora do ar o evento fica retido e é publicado quando o broker volta', async () => {
    const bus = new InMemoryBus();
    bus.definirDisponivel(false);
    setBus(bus);
    await initMessaging();

    const eventId = `outbox-sem-broker-${Date.now()}`;
    await publicarEvento({
      eventId,
      eventType: 'PedidoCriado',
      correlationId: 'SAGA-OUTBOX-SEM-BROKER',
      aggregateId: `agg-${eventId}`,
      context: 'Pedido',
      payload: { codigo: 'RU-SEM-BROKER-SQL', usuarioId: 'usuario-outbox-sql', valor: 1 },
    });
    expect(await contarOutboxPorEvento(eventId)).toBe(1);
    expect((await listarEventos()).some((e) => e.eventId === eventId)).toBe(false);

    bus.definirDisponivel(true);
    await drenarOutbox();
    expect((await listarEventos()).some((e) => e.eventId === eventId)).toBe(true);
    usarBusEmMemoria();
  });
});
