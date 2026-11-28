import fs from 'node:fs';
import path from 'node:path';

const envPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

if (!process.env.PORT?.trim()) {
  process.env.PORT = '3000';
}

if (!process.env.NODE_ENV?.trim()) {
  process.env.NODE_ENV = 'development';
}

export const DB_OPERATIONAL_DEFAULTS = {
  pedido: {
    host: '127.0.0.1',
    port: 5433,
    database: 'pedido_db',
    user: 'ru_pedido',
  },
  pagamento: {
    host: '127.0.0.1',
    port: 5434,
    database: 'pagamento_db',
    user: 'ru_pagamento',
  },
  preparo: {
    host: '127.0.0.1',
    port: 5435,
    database: 'preparo_db',
    user: 'ru_preparo',
  },
} as const;
