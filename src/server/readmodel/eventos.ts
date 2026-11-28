/**
 * Envelope canônico de eventos de domínio (ADR-008/ADR-010).
 * Mantido em um módulo próprio para que barramento, outbox, consumidor e projeção
 * compartilhem o mesmo contrato sem ciclos de importação.
 */

export type ContextoEvento = 'Pedido' | 'Pagamento' | 'Preparo';

export interface EventoDominio {
  eventId: string;
  eventType: string;
  occurredAt: string;
  correlationId: string;
  aggregateId: string;
  version: number;
  context: ContextoEvento;
  payload: Record<string, unknown>;
}

export type EventoInput = Omit<EventoDominio, 'eventId' | 'occurredAt' | 'version'> &
  Partial<Pick<EventoDominio, 'eventId' | 'occurredAt' | 'version'>>;
