import type { EventoDominio } from './eventos';

export type ManipuladorEvento = (evento: EventoDominio) => unknown | Promise<unknown>;

/**
 * ADR-010: abstração do broker. `InMemoryBus` mantém `npm test` e o replay sem RabbitMQ;
 * `RabbitBus` é usado em produção quando `RABBITMQ_URL` está configurada.
 */
export interface MessageBus {
  publicar(evento: EventoDominio): Promise<void>;
  consumir(fila: string, handler: ManipuladorEvento): Promise<void>;
}

/** Broker simulado: entrega em processo e pode ser derrubado para o teste de caos. */
export class InMemoryBus implements MessageBus {
  readonly publicacoes: EventoDominio[] = [];
  private readonly handlers = new Map<string, ManipuladorEvento>();
  private disponivel = true;

  definirDisponivel(disponivel: boolean): void {
    this.disponivel = disponivel;
  }

  get estaDisponivel(): boolean {
    return this.disponivel;
  }

  async publicar(evento: EventoDominio): Promise<void> {
    if (!this.disponivel) {
      throw new Error('Broker simulado fora do ar (InMemoryBus).');
    }
    this.publicacoes.push(evento);
    for (const handler of this.handlers.values()) {
      await handler(evento);
    }
  }

  async consumir(fila: string, handler: ManipuladorEvento): Promise<void> {
    this.handlers.set(fila, handler);
  }
}

let busAtual: MessageBus = new InMemoryBus();
let busInjetado = false;

export function getBus(): MessageBus {
  return busAtual;
}

/** Injeção usada pelos testes e pelo Relay/Consumidor (ADR-010). */
export function setBus(bus: MessageBus): void {
  busAtual = bus;
  busInjetado = true;
}

export function isBusInjetado(): boolean {
  return busInjetado;
}

/** Restaura o barramento em processo para suítes que não usam broker. */
export function usarBusEmMemoria(): void {
  busAtual = new InMemoryBus();
  busInjetado = true;
}
