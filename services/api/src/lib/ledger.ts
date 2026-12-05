import type { PoolClient } from 'pg';
import { HttpError } from './db.js';

/** Lock order everywhere: agent_wallets first, then wallets. Never reverse it (deadlock-safe). */
export async function lockAgent(c: PoolClient, agentId: string) {
  const { rows } = await c.query('SELECT balance FROM agent_wallets WHERE agent_id=$1 FOR UPDATE', [agentId]);
  if (!rows[0]) throw new HttpError(404, 'Agent wallet not found');
  return Number(rows[0].balance);
}

export async function lockCustomer(c: PoolClient, userId: string) {
  await c.query('INSERT INTO wallets(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  const { rows } = await c.query('SELECT balance FROM wallets WHERE user_id=$1 FOR UPDATE', [userId]);
  return Number(rows[0].balance);
}

export const adjustAgent = (c: PoolClient, id: string, delta: number) =>
  c.query('UPDATE agent_wallets SET balance = balance + $2, updated_at = now() WHERE agent_id=$1', [id, delta]);

export const adjustCustomer = (c: PoolClient, id: string, delta: number) =>
  c.query('UPDATE wallets SET balance = balance + $2, updated_at = now() WHERE user_id=$1', [id, delta]);

export async function record(c: PoolClient, e: {
  kind: string; from: string; to: string; amount: number; refType: string; refId: string; actor: string; key: string;
}) {
  const r = await c.query(
    `INSERT INTO coin_ledger(kind,from_account,to_account,amount,ref_type,ref_id,actor_id,idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (idempotency_key) DO NOTHING`,
    [e.kind, e.from, e.to, e.amount, e.refType, e.refId, e.actor, e.key]);
  if (r.rowCount === 0) throw new HttpError(409, 'Duplicate operation');
}
