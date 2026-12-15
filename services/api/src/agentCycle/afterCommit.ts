// Run side effects (a Telegram message, for example) only AFTER the database transaction has committed.
// A job is registered on the transaction's client; withTx() in db.ts / lib/db.ts runs the jobs after COMMIT and drops them
// after a rollback. Jobs run detached (never awaited by the request) and a failing job is logged, never thrown.
import type { PoolClient } from "pg";

type Job = () => void | Promise<void>;
const jobs = new WeakMap<object, Job[]>();

export function afterCommit(c: PoolClient, job: Job): void {
  const list = jobs.get(c);
  if (list) list.push(job);
  else jobs.set(c, [job]);
}

/** Called by withTx() right after COMMIT. Returns immediately. */
export function runAfterCommit(c: PoolClient): void {
  const list = jobs.get(c);
  if (!list) return;
  jobs.delete(c);
  for (const job of list) {
    setImmediate(() => {
      Promise.resolve()
        .then(job)
        .catch((e: any) => console.warn(JSON.stringify({ severity: "WARNING", message: "after-commit job failed", detail: String(e?.message ?? e).slice(0, 120) })));
    });
  }
}

/** Called by withTx() when the transaction rolls back or the commit outcome is unknown. */
export function dropAfterCommit(c: PoolClient): void {
  jobs.delete(c);
}
