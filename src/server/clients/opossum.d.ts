/**
 * Tipagem mínima da API usada de `opossum` (a biblioteca não publica `types`).
 * BR-11/ADR-019: apenas as opções e observações necessárias ao cliente do Núcleo.
 */
declare module 'opossum' {
  export interface OpossumOptions {
    timeout?: number;
    errorThresholdPercentage?: number;
    resetTimeout?: number;
    volumeThreshold?: number;
    rollingCountTimeout?: number;
    rollingCountBuckets?: number;
  }

  export interface OpossumStats {
    fires: number;
    failures: number;
    successes: number;
    rejects: number;
    timeouts: number;
  }

  export class CircuitBreaker<A extends (...args: never[]) => unknown> {
    constructor(action: A, options?: OpossumOptions);
    fire(...args: Parameters<A>): Promise<Awaited<ReturnType<A>>>;
    readonly opened: boolean;
    readonly closed: boolean;
    readonly halfOpen: boolean;
    readonly stats: OpossumStats;
    close(): void;
    open(): void;
    shutdown(): void;
  }

  export default CircuitBreaker;
}
