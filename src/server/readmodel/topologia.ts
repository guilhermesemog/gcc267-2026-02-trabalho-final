import { EventoDominio } from './eventos';

/** Topologia declarada em código por RabbitBus (exchange topic, fila própria e DLQ). */
export const EXCHANGE_EVENTOS = 'ru.eventos';
export const EXCHANGE_DLQ = 'ru.dlq';
export const FILA_READMODEL = 'ru.readmodel';
export const FILA_READMODEL_DLQ = `${FILA_READMODEL}.dlq`;

export function routingKeyDoEvento(evento: Pick<EventoDominio, 'eventType'>): string {
  return `${EXCHANGE_EVENTOS}.${evento.eventType}`;
}
