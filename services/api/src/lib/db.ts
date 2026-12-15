import { Pool, PoolClient } from 'pg';
import { dropAfterCommit, runAfterCommit } from '../agentCycle/afterCommit.js';

const databaseUrl = process.env.DATABASE_URL?.trim();
const hasSslMode = !!databaseUrl && /[?&]sslmode=/i.test(databaseUrl);
const isLocalHost = !!databaseUrl && /^postgres(ql)?:\/\/[^/]*@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(databaseUrl);

export const pool = new Pool({
  connectionString: databaseUrl,
  ...(hasSslMode || isLocalHost ? {} : { ssl: { rejectUnauthorized: true } }), // Neon requires TLS
  max: Number(process.env.DB_POOL ?? 10),
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 15_000,
  query_timeout: 10_000,
  keepAlive: true,
});

pool.on('error', (e) => {
  console.error(JSON.stringify({ severity: 'ERROR', message: 'pg pool error: ' + e.message, code: (e as any)?.code }));
});

pool.on('connect', (client) => {
  client.on('error', (e) => {
    console.error(JSON.stringify({ severity: 'ERROR', message: 'pg client error: ' + e.message, code: (e as any)?.code }));
  });
});

/** Run fn in one transaction; rolls back on any throw. */
export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    runAfterCommit(c);
    return out;
  } catch (e) {
    dropAfterCommit(c);
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export async function audit(c: Pick<PoolClient, 'query'>, actor: string | null, action: string, target?: string, detail: object = {}) {
  await c.query('INSERT INTO admin_audit_log(actor_id, action, target, detail) VALUES ($1,$2,$3,$4)',
    [actor, action, target ?? null, JSON.stringify(detail)]);
}
