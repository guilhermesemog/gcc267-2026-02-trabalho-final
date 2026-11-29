import { afterEach, describe, expect, it } from 'vitest';
import { InMemoryBus, setBus, usarBusEmMemoria } from '../readmodel/bus';
import { contarMensagensProcessadas } from '../readmodel/consumidor';
import { initMessaging } from '../readmodel/messaging';
import { drenarOutbox, listarOutboxPendentes } from '../readmodel/outbox';
import {
  EventoDominio,
  listarEventos,
  limparReadModel,
  obterMeusPedidos,
  publicarEvento,
} from '../readmodel/readModel';
import { AmqpConnection, RabbitBus } from '../readmodel/rabbitBus';

/** Serviços externos simulados: nenhum teste desta suíte exige RabbitMQ ou PostgreSQL. */
function eventoBase(overrides: Partial<EventoDominio> = {}): EventoDominio {
  const sufixo = Date.now().toString(36);
  return {
    eventId: `evt-${sufixo}`,
    eventType: 'PedidoCriado',
    occurredAt: new Date().toISOString(),
    correlationId: `SAGA-${sufixo}`,
    aggregateId: `agg-${sufixo}`,
    version: 1,
    context: 'Pedido',
    payload: { codigo: `RU-${sufixo}`, usuarioId: `usuario-${sufixo}`, valor: 10 },
    ...overrides,
  };
}

class CanalFalso {
  readonly exchanges: Array<{ nome: string; tipo: string }> = [];
  readonly filas: Array<{ nome: string; opcoes: Record<string, unknown> }> = [];
  readonly bindings: Array<{ fila: string; exchange: string; routingKey: string }> = [];
  readonly publicados: Array<{ exchange: string; routingKey: string; conteudo: string }> = [];

  async assertExchange(nome: string, tipo: string) {
    this.exchanges.push({ nome, tipo });
  }

  async assertQueue(nome: string, opcoes: Record<string, unknown>) {
    this.filas.push({ nome, opcoes });
  }

  async bindQueue(fila: string, exchange: string, routingKey: string) {
    this.bindings.push({ fila, exchange, routingKey });
  }

  publish(exchange: string, routingKey: string, conteudo: Buffer, _opcoes: unknown, callback?: (err?: Error | null) => void) {
    this.publicados.push({ exchange, routingKey, conteudo: conteudo.toString('utf8') });
    callback?.();
    return true;
  }

  async close() {}
}

describe('BR-01 — mensageria com outbox e consumidor idempotente', () => {
  afterEach(() => {
    usarBusEmMemoria();
  });

  it('broker fora do ar na gravação não perde evento; o relay publica ao voltar', async () => {
    const bus = new InMemoryBus();
    bus.definirDisponivel(false);
    setBus(bus);
    await initMessaging();
    await limparReadModel();

    const evento = eventoBase({
      eventId: `evt-sem-broker-${Date.now()}`,
      aggregateId: `agg-sem-broker-${Date.now()}`,
      payload: { codigo: 'RU-SEM-BROKER', usuarioId: 'usuario-sem-broker', valor: 10 },
    });

    await publicarEvento(evento);

    // O broker caiu: nada foi publicado, mas o evento ficou retido na outbox.
    expect(
      (await listarOutboxPendentes())
        .map((item) => item.evento.eventId)
        .filter((id) => id === evento.eventId)
    ).toHaveLength(1);
    expect(await obterMeusPedidos('usuario-sem-broker')).toHaveLength(0);

    bus.definirDisponivel(true);
    const resultado = await drenarOutbox();
    expect(resultado.publicados).toBeGreaterThanOrEqual(1);

    expect(
      (await listarOutboxPendentes())
        .map((item) => item.evento.eventId)
        .filter((id) => id === evento.eventId)
    ).toHaveLength(0);
    expect(await obterMeusPedidos('usuario-sem-broker')).toMatchObject([
      { pedidoId: evento.aggregateId, codigo: 'RU-SEM-BROKER', statusPedido: 'PENDENTE' },
    ]);
  });

  it('o mesmo eventId publicado três vezes aplica o efeito uma única vez', async () => {
    const bus = new InMemoryBus();
    setBus(bus);
    await initMessaging();
    await limparReadModel();
    const processadosAntes = await contarMensagensProcessadas();

    const evento = eventoBase({
      eventId: `evt-duplicado-${Date.now()}`,
      aggregateId: `agg-duplicado-${Date.now()}`,
      payload: { codigo: 'RU-PRIMEIRO', usuarioId: 'usuario-duplicado', valor: 1 },
    });

    await bus.publicar(evento);
    await bus.publicar({ ...evento, payload: { ...evento.payload, codigo: 'RU-SEGUNDO' } });
    await bus.publicar({ ...evento, payload: { ...evento.payload, codigo: 'RU-TERCEIRO' } });

    expect((await listarEventos()).filter((e) => e.eventId === evento.eventId)).toHaveLength(1);
    expect(await obterMeusPedidos('usuario-duplicado')).toMatchObject([
      { pedidoId: evento.aggregateId, codigo: 'RU-PRIMEIRO' },
    ]);
    expect((await contarMensagensProcessadas()) - processadosAntes).toBe(1);
  });

  it('declara exchange topic, fila própria e DLQ em código', async () => {
    const canal = new CanalFalso();
    const conexao = {
      createConfirmChannel: async () => canal,
      close: async () => {},
    } as unknown as AmqpConnection;
    const bus = new RabbitBus('amqp://servidor-falso', async () => conexao);
    await bus.conectar();

    expect(canal.exchanges).toContainEqual({ nome: 'ru.eventos', tipo: 'topic' });
    expect(canal.filas).toContainEqual({
      nome: 'ru.readmodel.dlq',
      opcoes: expect.objectContaining({ durable: true }),
    });
    expect(canal.bindings).toContainEqual(
      expect.objectContaining({ fila: 'ru.readmodel', exchange: 'ru.eventos' })
    );
    expect(canal.bindings).toContainEqual(
      expect.objectContaining({ fila: 'ru.readmodel.dlq', exchange: 'ru.dlq' })
    );

    const evento = eventoBase({ eventType: 'PedidoCriado' });
    await bus.publicar(evento);
    expect(canal.publicados[0]).toMatchObject({
      exchange: 'ru.eventos',
      routingKey: 'ru.eventos.PedidoCriado',
    });
    expect(JSON.parse(canal.publicados[0].conteudo)).toMatchObject({ eventId: evento.eventId });
  });
});
