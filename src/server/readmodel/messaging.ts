import { getBus, isBusInjetado, setBus } from './bus';
import { consumirEventoReadModel } from './consumidor';
import { drenarOutbox } from './outbox';
import { RabbitBus } from './rabbitBus';
import { FILA_READMODEL } from './topologia';

/**
 * Bootstrap do barramento: `RabbitBus` em produção (RABBITMQ_URL) e `InMemoryBus` nos testes.
 * Chamado por `initReadModel()` e por `publicarEvento()`, de forma idempotente.
 */
let busPadraoResolvido = false;
const consumidoresConfigurados = new WeakSet<object>();
let relayTimer: NodeJS.Timeout | undefined;
const INTERVALO_RELAY_MS = 1000;

export async function initMessaging(): Promise<void> {
  if (!busPadraoResolvido) {
    busPadraoResolvido = true;
    const url = process.env.RABBITMQ_URL?.trim();
    if (url && !isBusInjetado()) {
      setBus(new RabbitBus(url));
    }
  }

  const bus = getBus();
  const registrarConsumidor = () => bus.consumir(FILA_READMODEL, consumirEventoReadModel);
  if (!consumidoresConfigurados.has(bus)) {
    consumidoresConfigurados.add(bus);
    try {
      await registrarConsumidor();
    } catch (erro) {
      console.warn(
        '[rabbitmq] consumidor não registrado; o relay tentará novamente:',
        erro instanceof Error ? erro.message : String(erro)
      );
    }
  }

  // O relay só precisa de polling quando há broker externo; o barramento em processo
  // publica (e drena a outbox) no próprio `publicarEvento()`.
  if (bus instanceof RabbitBus && !relayTimer) {
    relayTimer = setInterval(() => {
      void (async () => {
        await registrarConsumidor();
        await drenarOutbox();
      })().catch((erro) => {
        console.error('[outbox] falha no relay:', erro instanceof Error ? erro.message : erro);
      });
    }, INTERVALO_RELAY_MS);
    relayTimer.unref?.();
  }
}
