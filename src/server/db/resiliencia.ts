/**
 * D7 / ADR-011 — primitives de resiliência sem novas dependências.
 * Premissas aprovadas: timeout de 2 s, até 3 tentativas com backoff+jitter apenas em
 * operações idempotentes e circuit breaker que abre após 5 falhas consecutivas,
 * permanece aberto por 30 s e permite uma chamada em meio-aberto.
 */

export const TIMEOUT_PADRAO_MS = 2_000;
export const MAX_TENTATIVAS = 3;
export const LIMITE_FALHAS_PADRAO = 5;
export const JANELA_CIRCUITO_ABERTO_MS = 30_000;

/** Falha transitória: candidata a retry (apenas em operação idempotente). */
export class ErroTransiente extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroTransiente';
  }
}

export class TimeoutError extends ErroTransiente {
  constructor(operacao: string, limiteMs: number) {
    super(`Timeout de ${limiteMs} ms na operação "${operacao}".`);
    this.name = 'TimeoutError';
  }
}

export class CircuitOpenError extends ErroTransiente {
  constructor(nome: string) {
    super(`Circuit breaker "${nome}" aberto: chamada suprimida.`);
    this.name = 'CircuitOpenError';
  }
}

export type EstadoCircuito = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  nome?: string;
  limiteFalhas?: number;
  janelaMs?: number;
  /** Relógio injetável — permite testar os 30 s sem esperar. */
  agora?: () => number;
}

export interface MetricasCircuito {
  falhasConsecutivas: number;
  aberturas: number;
  chamadas: number;
  chamadasSuprimidas: number;
  sucessos: number;
}

export class CircuitBreaker {
  private readonly nome: string;
  private readonly limiteFalhas: number;
  private readonly janelaMs: number;
  private readonly agora: () => number;
  private estadoInterno: EstadoCircuito = 'closed';
  private falhasConsecutivas = 0;
  private abertaEm = 0;
  private sondaEmVoo = false;
  private metricasInternas: MetricasCircuito = {
    falhasConsecutivas: 0,
    aberturas: 0,
    chamadas: 0,
    chamadasSuprimidas: 0,
    sucessos: 0,
  };

  constructor(opcoes: CircuitBreakerOptions = {}) {
    this.nome = opcoes.nome ?? 'servico';
    this.limiteFalhas = opcoes.limiteFalhas ?? LIMITE_FALHAS_PADRAO;
    this.janelaMs = opcoes.janelaMs ?? JANELA_CIRCUITO_ABERTO_MS;
    this.agora = opcoes.agora ?? (() => Date.now());
  }

  get estado(): EstadoCircuito {
    if (
      this.estadoInterno === 'open' &&
      this.agora() - this.abertaEm >= this.janelaMs
    ) {
      return 'half-open';
    }
    return this.estadoInterno;
  }

  get metricas(): MetricasCircuito {
    return { ...this.metricasInternas, falhasConsecutivas: this.falhasConsecutivas };
  }

  reset(): void {
    this.estadoInterno = 'closed';
    this.falhasConsecutivas = 0;
    this.abertaEm = 0;
    this.sondaEmVoo = false;
    this.metricasInternas = {
      falhasConsecutivas: 0,
      aberturas: 0,
      chamadas: 0,
      chamadasSuprimidas: 0,
      sucessos: 0,
    };
  }

  async executar<T>(operacao: () => Promise<T> | T): Promise<T> {
    const estado = this.estado;
    if (estado === 'open') {
      this.metricasInternas.chamadasSuprimidas++;
      throw new CircuitOpenError(this.nome);
    }

    if (estado === 'half-open') {
      // Em meio-aberto apenas uma sonda pode passar; as demais são suprimidas.
      if (this.sondaEmVoo) {
        this.metricasInternas.chamadasSuprimidas++;
        throw new CircuitOpenError(this.nome);
      }
      this.sondaEmVoo = true;
      this.metricasInternas.chamadas++;
      try {
        const resultado = await operacao();
        this.fechar();
        return resultado;
      } catch (err) {
        this.abrir();
        throw err;
      } finally {
        this.sondaEmVoo = false;
      }
    }

    this.metricasInternas.chamadas++;
    try {
      const resultado = await operacao();
      this.falhasConsecutivas = 0;
      this.metricasInternas.sucessos++;
      return resultado;
    } catch (err) {
      this.falhasConsecutivas++;
      if (this.falhasConsecutivas >= this.limiteFalhas) this.abrir();
      throw err;
    }
  }

  private abrir(): void {
    this.estadoInterno = 'open';
    this.abertaEm = this.agora();
    this.metricasInternas.aberturas++;
  }

  private fechar(): void {
    this.estadoInterno = 'closed';
    this.falhasConsecutivas = 0;
    this.abertaEm = 0;
  }
}

/** Cerca uma chamada síncrona com o timeout aprovado no ADR-011. */
export async function withTimeout<T>(
  operacao: () => Promise<T> | T,
  limiteMs = TIMEOUT_PADRAO_MS,
  nome = 'operacao'
): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(operacao),
      new Promise<never>((_resolve, reject) => {
        temporizador = setTimeout(() => reject(new TimeoutError(nome, limiteMs)), limiteMs);
        temporizador.unref?.();
      }),
    ]);
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }
}

export interface RetryOptions {
  tentativas?: number;
  atrasoBaseMs?: number;
  jitter?: number;
  deveTentar?: (erro: unknown) => boolean;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Retry com backoff exponencial e jitter. Por padrão só retenta ErroTransiente:
 * erros de negócio (saldo insuficiente, validação) não são tornados a executar.
 */
export async function retry<T>(operacao: () => Promise<T> | T, opcoes: RetryOptions = {}): Promise<T> {
  const tentativas = opcoes.tentativas ?? MAX_TENTATIVAS;
  const atrasoBaseMs = opcoes.atrasoBaseMs ?? 50;
  const jitter = opcoes.jitter ?? 0.25;
  const deveTentar = opcoes.deveTentar ?? ((erro: unknown) => erro instanceof ErroTransiente);
  const random = opcoes.random ?? Math.random;
  const sleep = opcoes.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let ultimoErro: unknown;
  for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
    try {
      return await operacao();
    } catch (erro) {
      ultimoErro = erro;
      if (tentativa === tentativas || !deveTentar(erro)) break;
      const fator = 2 ** (tentativa - 1);
      const atraso = Math.max(0, atrasoBaseMs * fator * (1 + random() * jitter));
      await sleep(atraso);
    }
  }
  throw ultimoErro;
}
