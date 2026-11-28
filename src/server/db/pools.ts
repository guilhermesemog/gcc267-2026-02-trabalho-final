import { Pool, PoolConfig } from 'pg';
import { DB_OPERATIONAL_DEFAULTS } from './env';

export type ContextoDbNome = 'pedido' | 'pagamento' | 'preparo';
export type PersistenceStatus = 'postgres' | 'in-memory' | 'error';
export type StatusServico = 'up' | 'degraded';

const pools: Partial<Record<ContextoDbNome, Pool>> = {};

function createPool(config: PoolConfig, label: ContextoDbNome): Pool {
  const pool = new Pool({
    ...config,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });
  pool.on('error', (err) => {
    console.error(`[postgres:${label}] Erro inesperado no pool de conexões:`, err.message);
  });
  return pool;
}

function buildConfigFromEnv(contexto: ContextoDbNome): PoolConfig | null {
  const prefix = contexto.toUpperCase();
  const url = process.env[`DATABASE_URL_${prefix}`]?.trim();
  if (url) {
    return { connectionString: url };
  }

  const host = process.env[`${prefix}_DB_HOST`]?.trim();
  const password = process.env[`${prefix}_DB_PASSWORD`]?.trim();

  // Só ativa PostgreSQL por variáveis individuais se host ou senha tiverem sido informados
  if (!host && !password) {
    return null;
  }

  const defaults = DB_OPERATIONAL_DEFAULTS[contexto];
  const portRaw = Number(process.env[`${prefix}_DB_PORT`]);
  return {
    host: host || defaults.host,
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : defaults.port,
    database: process.env[`${prefix}_DB_NAME`]?.trim() || defaults.database,
    user: process.env[`${prefix}_DB_USER`]?.trim() || defaults.user,
    password: password || undefined,
  };
}

export function getContextPool(contexto: ContextoDbNome): Pool | null {
  if (pools[contexto]) {
    return pools[contexto]!;
  }

  const config = buildConfigFromEnv(contexto);
  if (!config) {
    return null;
  }

  const pool = createPool(config, contexto);
  pools[contexto] = pool;
  return pool;
}

export async function waitForPoolReady(pool: Pool, label: ContextoDbNome): Promise<void> {
  const maxAttempts = 15;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw new Error(
          `Não foi possível conectar ao PostgreSQL do contexto "${label}" após ${maxAttempts} tentativas: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

export async function checkDatabasesHealth(): Promise<{
  ok: boolean;
  mode: 'postgres' | 'hybrid' | 'in-memory';
  contexts: Record<ContextoDbNome, 'postgres' | 'in-memory' | 'error'>;
}> {
  const names: ContextoDbNome[] = ['pedido', 'pagamento', 'preparo'];
  const contexts: Record<ContextoDbNome, 'postgres' | 'in-memory' | 'error'> = {
    pedido: 'in-memory',
    pagamento: 'in-memory',
    preparo: 'in-memory',
  };

  let postgresCount = 0;
  let hasError = false;

  await Promise.all(
    names.map(async (name) => {
      const pool = getContextPool(name);
      if (!pool) {
        contexts[name] = 'in-memory';
        return;
      }
      postgresCount++;
      try {
        await pool.query('SELECT 1');
        contexts[name] = 'postgres';
      } catch {
        contexts[name] = 'error';
        hasError = true;
      }
    })
  );

  const mode =
    postgresCount === 0
      ? 'in-memory'
      : postgresCount === names.length
      ? 'postgres'
      : 'hybrid';

  return {
    ok: !hasError,
    mode,
    contexts,
  };
}

/** /health/live: o processo está vivo, independentemente das dependências. */
export function comporRespostaVivo(): {
  status: 'ok';
  service: string;
} {
  return { status: 'ok', service: 'ru-digital' };
}

export interface ContextoReady {
  status: StatusServico;
  persistence: PersistenceStatus;
}

/** /health/ready: estado separado por contexto (D7). */
export function comporRespostaPronto(
  dbHealth: Awaited<ReturnType<typeof checkDatabasesHealth>>,
  circuitoPagamentoAberto: boolean,
  pagamentoIndisponivel = false
): {
  status: 'ok' | 'degraded';
  service: string;
  ok: boolean;
  mode: 'postgres' | 'hybrid' | 'in-memory';
  databases: Record<ContextoDbNome, PersistenceStatus>;
  contexts: Record<ContextoDbNome, ContextoReady>;
} {
  const contextos: ContextoDbNome[] = ['pedido', 'pagamento', 'preparo'];
  const contexts = Object.fromEntries(
    contextos.map((nome) => {
      const persistence = dbHealth.contexts[nome];
      const pagamentoDegradado =
        nome === 'pagamento' && (circuitoPagamentoAberto || pagamentoIndisponivel);
      return [
        nome,
        {
          status: pagamentoDegradado || persistence === 'error' ? 'degraded' : 'up',
          persistence,
        },
      ];
    })
  ) as Record<ContextoDbNome, ContextoReady>;

  const ok = Object.values(contexts).every((contexto) => contexto.status === 'up');
  return {
    status: ok ? 'ok' : 'degraded',
    service: 'ru-digital',
    ok,
    mode: dbHealth.mode,
    databases: dbHealth.contexts,
    contexts,
  };
}
