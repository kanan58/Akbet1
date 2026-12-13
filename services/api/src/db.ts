import pg from "pg";
import { dropAfterCommit, runAfterCommit } from "./agentCycle/afterCommit.js";

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error(JSON.stringify({ severity: "ERROR", message: "DATABASE_URL environment variable is required" }));
  process.exit(1);
}

const hasSslMode = /[?&]sslmode=/i.test(databaseUrl);
const isLocalHost = /^postgres(ql)?:\/\/[^/]*@(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(databaseUrl);

const poolConfig: pg.PoolConfig & { maxLifetimeSeconds?: number } = {
  connectionString: databaseUrl,
  ...(hasSslMode || isLocalHost ? {} : { ssl: { rejectUnauthorized: false } }),
  max: Number(process.env.DB_POOL ?? 10),     // per instance. instances x this must stay below the database's max_connections
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 15_000,            // a suspended Neon database needs a few seconds to wake up
  query_timeout: 10_000,                      // client-side query timeout (safe with Neon PgBouncer -pooler)
  keepAlive: true,
  maxLifetimeSeconds: 300,                    // recycle connections every ~5 minutes
};

export const pool = new pg.Pool(poolConfig);

pool.on("error", (e) => {
  console.error(JSON.stringify({ severity: "ERROR", message: "pg pool error: " + e.message, code: (e as any)?.code }));
});

pool.on("connect", (client) => {
  client.on("error", (e) => {
    console.error(JSON.stringify({ severity: "ERROR", message: "pg client error: " + e.message, code: (e as any)?.code }));
  });
});

// True when the database could not be reached (asleep, restarting, connection dropped). Safe for the browser to retry.
export function isDbUnavailable(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null;
  if (!x) return false;
  if (["ECONNREFUSED", "ECONNRESET", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "57P01", "57P02", "57P03", "08000", "08001", "08003", "08004", "08006", "08P01"].includes(x.code ?? "")) return true;
  return /timeout exceeded when trying to connect|Connection terminated|connection timeout|Client has encountered a connection error|socket hang up|read ECONNRESET/i.test(x.message ?? "");
}

function isDeadlock(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === "40P01" || code === "40001";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CONNECT_RETRY_DELAYS = [250, 750, 1500];
const DEADLOCK_RETRY_DELAYS = [50, 150, 300];

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

// Retries read-only or idempotent operations when Neon is waking from sleep.
export async function withDbRetry<T>(fn: () => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (isDbUnavailable(e) && attempt < CONNECT_RETRY_DELAYS.length) {
        await sleep(CONNECT_RETRY_DELAYS[attempt++]);
        continue;
      }
      throw e;
    }
  }
}

export interface TxOptions {
  duplicateMessage?: string;
  statementTimeoutMs?: number;
}

// Runs fn inside one database transaction.
// Retries initial connection cold starts (before any business query runs) and deadlocks only.
// Never retries after a dropped socket post-query.
export async function withTx<T>(fn: (c: pg.PoolClient) => Promise<T>, opts: TxOptions = {}): Promise<T> {
  const timeoutMs = Math.max(1000, Math.floor(opts.statementTimeoutMs ?? 10_000));
  let connectAttempt = 0;
  let deadlockAttempt = 0;

  for (;;) {
    let c: pg.PoolClient | null = null;
    try {
      c = await pool.connect();
      await c.query("begin");
      await c.query(`set local statement_timeout = ${timeoutMs}`);
    } catch (e: any) {
      if (c) {
        try { c.release(e); } catch {}
      }
      if (isDbUnavailable(e) && connectAttempt < CONNECT_RETRY_DELAYS.length) {
        await sleep(CONNECT_RETRY_DELAYS[connectAttempt++]);
        continue;
      }
      throw e;
    }

    let released = false;
    try {
      const r = await fn(c);
      await c.query("commit");
      runAfterCommit(c);   // side effects registered with afterCommit() (Telegram alerts); detached, never throws
      c.release();
      released = true;
      return r;
    } catch (e: any) {
      dropAfterCommit(c);
      if (isDbUnavailable(e)) {
        // Socket dropped mid-transaction or on commit: destroy broken client and never retry.
        try { c.release(e); } catch {}
        released = true;
        throw e;
      }

      let rollbackErr: Error | undefined;
      try {
        await c.query("rollback");
      } catch (rb: any) {
        rollbackErr = rb instanceof Error ? rb : new Error(String(rb));
      }
      try { c.release(rollbackErr); } catch {}
      released = true;

      if (isDeadlock(e) && deadlockAttempt < DEADLOCK_RETRY_DELAYS.length) {
        await sleep(DEADLOCK_RETRY_DELAYS[deadlockAttempt++]);
        continue;
      }
      if (e?.code === "23505") throw new HttpError(409, opts.duplicateMessage ?? "Duplicate request");
      throw e;
    } finally {
      if (!released) {
        try { c.release(); } catch {}
      }
    }
  }
}
