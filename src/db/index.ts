import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

const globalForDb = globalThis as unknown as {
  contaEcPgPool?: pg.Pool;
};

function getPool(): pg.Pool {
  if (!globalForDb.contaEcPgPool) {
    globalForDb.contaEcPgPool = new Pool({
      host: process.env.SQL_HOST || '127.0.0.1',
      port: Number(process.env.SQL_PORT || 5432),
      user: process.env.SQL_USER || process.env.SQL_ADMIN_USER,
      password: process.env.SQL_PASSWORD || process.env.SQL_ADMIN_PASSWORD,
      database: process.env.SQL_DB_NAME || 'postgres',
      ssl: process.env.SQL_SSL === 'true' ? { rejectUnauthorized: false } : false,
      max: 5,
      idleTimeoutMillis: 30000,
    });
  }
  return globalForDb.contaEcPgPool;
}

export const pool = getPool();
export const db = drizzle(pool, { schema });
