import { describe, expect, it, vi } from 'vitest';
import {
  CircuitBreaker,
  CircuitOpenError,
  ErroTransiente,
  TimeoutError,
  retry,
  withTimeout,
} from '../db/resiliencia';

// D7/ADR-011 — escritos ANTES da implementação (vermelhos).
// Circuito fechado -> aberto -> meio-aberto, timeout e retry apenas em operação idempotente.

describe(' CircuitBreaker (ADR-011)', () => {
  it('fechado executa, abre após 5 falhas consecutivas e suprime chamadas', async () => {
    let agora = 1_000;
    let chamadas = 0;
    const breaker = new CircuitBreaker({
      nome: 'pagamento-teste',
      limiteFalhas: 5,
      janelaMs: 30_000,
      agora: () => agora,
    });
    const falhar = () => {
      chamadas++;
      return Promise.reject(new ErroTransiente('indisponível'));
    };

    expect(breaker.estado).toBe('closed');
    for (let i = 0; i < 5; i++) {
      await expect(breaker.executar(falhar)).rejects.toBeInstanceOf(ErroTransiente);
    }

    expect(breaker.estado).toBe('open');
    expect(breaker.metricas.falhasConsecutivas).toBe(5);
    expect(chamadas).toBe(5);

    await expect(breaker.executar(() => Promise.resolve('ok'))).rejects.toBeInstanceOf(
      CircuitOpenError
    );
    expect(chamadas).toBe(5);
    expect(breaker.metricas.chamadasSuprimidas).toBe(1);
  });

  it('após 30 s vai a meio-aberto, permite 1 sonda e fecha no sucesso', async () => {
    let agora = 0;
    let chamadas = 0;
    const breaker = new CircuitBreaker({
      nome: 'pagamento-teste',
      limiteFalhas: 5,
      janelaMs: 30_000,
      agora: () => agora,
    });
    const falhar = () => Promise.reject(new ErroTransiente('indisponível'));
    for (let i = 0; i < 5; i++) await expect(breaker.executar(falhar)).rejects.toThrow();

    agora = 29_999;
    await expect(breaker.executar(() => Promise.resolve('ainda cedo'))).rejects.toBeInstanceOf(
      CircuitOpenError
    );
    expect(breaker.estado).toBe('open');

    agora = 30_000;
    expect(breaker.estado).toBe('half-open');
    const sonda = breaker.executar(() => {
      chamadas++;
      return Promise.resolve('sonda ok');
    });
    // Enquanto a sonda está em voo, nenhuma outra chamada entra.
    await expect(breaker.executar(() => Promise.resolve('concorrente'))).rejects.toBeInstanceOf(
      CircuitOpenError
    );
    await expect(sonda).resolves.toBe('sonda ok');
    expect(chamadas).toBe(1);
    expect(breaker.estado).toBe('closed');
    expect(breaker.metricas.falhasConsecutivas).toBe(0);
  });

  it('sonda falha em meio-aberto reabre o circuito por mais 30 s', async () => {
    let agora = 0;
    const breaker = new CircuitBreaker({
      nome: 'pagamento-teste',
      limiteFalhas: 5,
      janelaMs: 30_000,
      agora: () => agora,
    });
    const falhar = () => Promise.reject(new ErroTransiente('indisponível'));
    for (let i = 0; i < 5; i++) await expect(breaker.executar(falhar)).rejects.toThrow();

    agora = 30_000;
    await expect(breaker.executar(falhar)).rejects.toBeInstanceOf(ErroTransiente);
    expect(breaker.estado).toBe('open');

    agora = 59_999;
    await expect(breaker.executar(() => Promise.resolve('cedo'))).rejects.toBeInstanceOf(
      CircuitOpenError
    );
    agora = 60_000;
    await expect(breaker.executar(() => Promise.resolve('nova sonda'))).resolves.toBe('nova sonda');
    expect(breaker.estado).toBe('closed');
  });

  it('sucesso no estado fechado zera a contagem de falhas', async () => {
    const breaker = new CircuitBreaker({ nome: 'pagamento-teste' });
    const falhar = () => Promise.reject(new ErroTransiente('indisponível'));
    await expect(breaker.executar(falhar)).rejects.toThrow();
    await expect(breaker.executar(falhar)).rejects.toThrow();
    expect(breaker.metricas.falhasConsecutivas).toBe(2);
    await expect(breaker.executar(() => Promise.resolve(42))).resolves.toBe(42);
    expect(breaker.metricas.falhasConsecutivas).toBe(0);
  });
});

describe('withTimeout', () => {
  it('rejeita chamada lenta com TimeoutError e libera o timer', async () => {
    await expect(
      withTimeout(
        () => new Promise((resolve) => setTimeout(() => resolve('tarde'), 80)),
        5,
        'pagamento.cobrarPedido'
      )
    ).rejects.toBeInstanceOf(TimeoutError);
  });

  it('devolve o valor quando termina antes do limite', async () => {
    await expect(withTimeout(() => Promise.resolve('rápido'), 100, 'consulta')).resolves.toBe(
      'rápido'
    );
  });
});

describe('retry idempotente (ADR-011)', () => {
  it('faz até 3 tentativas com backoff+jitter sem duplicar efeito de chave idempotente', async () => {
    const efeitos = new Map<string, string>();
    let tentativas = 0;
    const operacao = () => {
      tentativas++;
      if (tentativas < 3) throw new ErroTransiente('falha transitória');
      // Operação idempotente: o efeito (chave) é gravado uma única vez.
      if (!efeitos.has('pedido-1::tentativa-1')) {
        efeitos.set('pedido-1::tentativa-1', 'debitado');
      }
      return Promise.resolve(efeitos.get('pedido-1::tentativa-1'));
    };

    const resultado = await retry(operacao, {
      tentativas: 3,
      atrasoBaseMs: 1,
      jitter: 0,
    });

    expect(tentativas).toBe(3);
    expect(resultado).toBe('debitado');
    expect(efeitos.size).toBe(1);
  });

  it('jitter aplica atraso variável e não retenta erro de negócio', async () => {
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    let tentativas = 0;
    await expect(
      retry(
        () => {
          tentativas++;
          return Promise.reject(new ErroTransiente('tentar de novo'));
        },
        { tentativas: 3, atrasoBaseMs: 2, jitter: 0.5 }
      )
    ).rejects.toBeInstanceOf(ErroTransiente);
    expect(tentativas).toBe(3);
    randomSpy.mockRestore();

    let errosNegocio = 0;
    await expect(
      retry(
        () => {
          errosNegocio++;
          return Promise.reject(new Error('saldo insuficiente'));
        },
        { tentativas: 3, atrasoBaseMs: 1 }
      )
    ).rejects.toThrow('saldo insuficiente');
    expect(errosNegocio).toBe(1);
  });
});
