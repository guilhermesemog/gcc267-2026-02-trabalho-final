import { describe, expect, it } from 'vitest';
import { criarCircuitoPagamentoHttp } from '../clients/pagamento';
import { CircuitOpenError } from '../db/resiliencia';

/**
 * BR-11/ADR-019 — os estados do circuito são observáveis na biblioteca opossum.
 * Parâmetros curtos apenas neste teste; em produção valem os limites do ADR-011.
 */

const opcoesDeTeste = {
  volumeThreshold: 2,
  errorThresholdPercentage: 50,
  resetTimeout: 40,
  rollingCountTimeout: 1_000,
  rollingCountBuckets: 10,
  timeout: 100,
};

describe('opossum no Núcleo → Pagamento', () => {
  it('fechado → aberto (fail-fast sem chamar a ação) → meio-aberto → fechado', async () => {
    const circuito = criarCircuitoPagamentoHttp(opcoesDeTeste);
    let chamadas = 0;
    const falhar = () => {
      chamadas++;
      return Promise.reject(new Error('Pagamento indisponível'));
    };

    expect(circuito.estado).toBe('closed');
    await expect(circuito.executar(falhar)).rejects.toThrow('Pagamento indisponível');
    await expect(circuito.executar(falhar)).rejects.toThrow('Pagamento indisponível');
    expect(circuito.estado).toBe('open');
    expect(circuito.estatisticasOpossum.fires).toBe(2);
    expect(circuito.metricas.chamadas).toBe(2);

    await expect(circuito.executar(() => Promise.resolve('suprimida'))).rejects.toBeInstanceOf(
      CircuitOpenError
    );
    expect(chamadas).toBe(2);
    expect(circuito.metricas.chamadasSuprimidas).toBe(1);

    await new Promise((resolve) => setTimeout(resolve, 55));
    expect(circuito.estado).toBe('half-open');
    await expect(circuito.executar(() => Promise.resolve('sonda ok'))).resolves.toBe('sonda ok');
    expect(circuito.estado).toBe('closed');
    expect(circuito.estatisticasOpossum.successes).toBe(1);
    circuito.shutdown();
  });

  it('timeout da biblioteca conta como falha e o reset devolve o circuito ao estado fechado', async () => {
    const circuito = criarCircuitoPagamentoHttp({ ...opcoesDeTeste, timeout: 15 });
    await expect(
      circuito.executar(() => new Promise((resolve) => setTimeout(() => resolve('tarde'), 80)))
    ).rejects.toThrow();
    await expect(
      circuito.executar(() => new Promise((resolve) => setTimeout(() => resolve('tarde'), 80)))
    ).rejects.toThrow();
    expect(circuito.estado).toBe('open');
    expect(circuito.estatisticasOpossum.timeouts).toBe(2);

    circuito.reset();
    expect(circuito.estado).toBe('closed');
    await expect(circuito.executar(() => Promise.resolve('ok'))).resolves.toBe('ok');
    circuito.shutdown();
  });
});
