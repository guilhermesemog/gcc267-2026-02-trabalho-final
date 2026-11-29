import { describe, expect, it } from 'vitest';
import { criarCircuitoPreparoHttp } from '../clients/preparo';
import { CircuitOpenError } from '../db/resiliencia';

/** BR-12/ADR-019: opossum também protege as chamadas do Núcleo ao Preparo. */
const opcoesDeTeste = {
  volumeThreshold: 2,
  errorThresholdPercentage: 50,
  resetTimeout: 40,
  rollingCountTimeout: 1_000,
  rollingCountBuckets: 10,
  timeout: 100,
};

describe('opossum no Núcleo → Preparo', () => {
  it('fecha, abre com fail-fast e recupera em meio-aberto', async () => {
    const circuito = criarCircuitoPreparoHttp(opcoesDeTeste);
    let chamadas = 0;
    const falhar = () => {
      chamadas++;
      return Promise.reject(new Error('Preparo indisponível'));
    };

    expect(circuito.estado).toBe('closed');
    await expect(circuito.executar(falhar)).rejects.toThrow('Preparo indisponível');
    await expect(circuito.executar(falhar)).rejects.toThrow('Preparo indisponível');
    expect(circuito.estado).toBe('open');
    expect(circuito.estatisticasOpossum.fires).toBe(2);

    await expect(circuito.executar(() => Promise.resolve('suprimida'))).rejects.toBeInstanceOf(
      CircuitOpenError
    );
    expect(chamadas).toBe(2);

    await new Promise((resolve) => setTimeout(resolve, 55));
    expect(circuito.estado).toBe('half-open');
    await expect(circuito.executar(() => Promise.resolve('sonda ok'))).resolves.toBe('sonda ok');
    expect(circuito.estado).toBe('closed');
    circuito.shutdown();
  });
});
