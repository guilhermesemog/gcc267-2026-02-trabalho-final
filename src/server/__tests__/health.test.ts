import { describe, expect, it } from 'vitest';
import {
  checkDatabasesHealth,
  comporRespostaPronto,
  comporRespostaVivo,
  type ContextoDbNome,
} from '../db/pools';

// D7 — health checks separados por serviço; /api/health permanece compatível.

describe('health checks', () => {
  it('liveness é independente das dependências', () => {
    expect(comporRespostaVivo()).toMatchObject({ status: 'ok', service: 'ru-digital' });
  });

  it('readability reporta o estado de cada contexto', async () => {
    const db = await checkDatabasesHealth();
    const resposta = comporRespostaPronto(db, false);
    const contextos: ContextoDbNome[] = ['pedido', 'pagamento', 'preparo'];
    for (const contexto of contextos) {
      expect(resposta.contexts[contexto]).toBeTruthy();
      expect(['up', 'degraded']).toContain(resposta.contexts[contexto].status);
      expect(['postgres', 'in-memory', 'error']).toContain(
        resposta.contexts[contexto].persistence
      );
    }
    expect(resposta.status).toBe(db.ok ? 'ok' : 'degraded');
    expect(resposta.service).toBe('ru-digital');
  });

  it('circuito aberto ou falha simulada degradam apenas o contexto de Pagamento', async () => {
    const db = await checkDatabasesHealth();
    for (const resposta of [
      comporRespostaPronto(db, true),
      comporRespostaPronto(db, false, true),
    ]) {
      expect(resposta.contexts.pagamento.status).toBe('degraded');
      expect(resposta.contexts.pedido.status).toBe('up');
      expect(resposta.status).toBe('degraded');
      expect(resposta.ok).toBe(false);
    }
  });
});
