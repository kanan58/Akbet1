import type { Pool, PoolClient } from 'pg';
import { createRng, hashSeed, newServerSeed, type Rng } from './fair';
import type { WalletAdapter } from './wallet-adapter';

export interface Round {
  id: string; userId: string; game: string; status: 'open' | 'settled' | 'void';
  stake: number; payout: number; state: Record<string, unknown>; nonce: number; seedId: string;
}

const assertMoney = (n: number, label: string): void => {
  if (!Number.isSafeInteger(n) || n <= 0) throw new RangeError(`${label} must be a positive integer`);
};

const toRound = (r: any): Round => ({
  id: String(r.id), userId: r.user_id, game: r.game, status: r.status,
  stake: Number(r.stake), payout: Number(r.payout), state: r.state, nonce: r.nonce, seedId: String(r.seed_id),
});

async function tx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

const audit = (c: PoolClient, roundId: string | null, userId: string, event: string, detail: object) =>
  c.query('INSERT INTO game_audit_log (round_id, user_id, event, detail) VALUES ($1,$2,$3,$4)',
    [roundId, userId, event, JSON.stringify(detail)]);

/** Returns the user's active seed row, locked, creating one if needed. */
async function lockActiveSeed(c: PoolClient, userId: string, clientSeed: string) {
  const sel = 'SELECT * FROM game_seeds WHERE user_id=$1 AND active FOR UPDATE';
  let r = await c.query(sel, [userId]);
  if (!r.rowCount) {
    const s = newServerSeed();
    await c.query(
      `INSERT INTO game_seeds (user_id, server_seed, server_seed_hash, client_seed)
       VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [userId, s, hashSeed(s), clientSeed]);
    r = await c.query(sel, [userId]);
  }
  return r.rows[0];
}

export interface StartParams {
  userId: string; game: string; stake: number; idempotencyKey: string; clientSeed: string;
  /** Pure function: derives initial state from RNG. Must not do I/O. */
  init: (rng: Rng) => { state: Record<string, unknown>; payout?: number };
}

/** Debits the stake and opens a round atomically. Replays return the original round. */
export function startRound(pool: Pool, wallet: WalletAdapter, p: StartParams): Promise<Round> {
  assertMoney(p.stake, 'stake');
  return tx(pool, async (c) => {
    const existing = await c.query('SELECT * FROM game_rounds WHERE user_id=$1 AND idempotency_key=$2', [p.userId, p.idempotencyKey]);
    if (existing.rowCount) return toRound(existing.rows[0]);

    const seed = await lockActiveSeed(c, p.userId, p.clientSeed);
    const nonce: number = seed.nonce;
    await c.query('UPDATE game_seeds SET nonce = nonce + 1 WHERE id=$1', [seed.id]);

    await wallet.debit(c, { userId: p.userId, amount: p.stake, key: `bet:${p.userId}:${p.idempotencyKey}`, reason: `${p.game}:bet` });
    const out = p.init(createRng(seed.server_seed, seed.client_seed, nonce));
    const instant = out.payout !== undefined;
    if (instant && (!Number.isSafeInteger(out.payout) || out.payout! < 0)) throw new RangeError('invalid payout');
    const ins = await c.query(
      `INSERT INTO game_rounds (user_id, game, stake, state, seed_id, nonce, idempotency_key, status, payout, settled_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $10 THEN now() END) RETURNING *`,
      [p.userId, p.game, p.stake, JSON.stringify(out.state), seed.id, nonce, p.idempotencyKey,
       instant ? 'settled' : 'open', out.payout ?? 0, instant]);
    const round = toRound(ins.rows[0]);
    await audit(c, round.id, p.userId, 'round_start', { game: p.game, stake: p.stake, nonce });
    if (instant && out.payout! > 0) {
      await wallet.credit(c, { userId: p.userId, amount: out.payout!, key: `win:${round.id}`, reason: `${p.game}:win` });
    }
    if (instant) await audit(c, round.id, p.userId, 'round_settled', { payout: out.payout });
    return round;
  });
}

/** Loads an open round locked, hands it to `step`, and persists the result. Settles once, ever. */
export function actOnRound(
  pool: Pool, wallet: WalletAdapter,
  p: { userId: string; roundId: string },
  step: (round: Round, rng: Rng) => { state: Record<string, unknown>; payout?: number },
): Promise<Round> {
  return tx(pool, async (c) => {
    const r = await c.query('SELECT * FROM game_rounds WHERE id=$1 AND user_id=$2 FOR UPDATE', [p.roundId, p.userId]);
    if (!r.rowCount) throw new Error('Round not found');
    const round = toRound(r.rows[0]);
    if (round.status !== 'open') return round; // already settled: idempotent

    const s = (await c.query('SELECT server_seed, client_seed FROM game_seeds WHERE id=$1', [round.seedId])).rows[0];
    const out = step(round, createRng(s.server_seed, s.client_seed, round.nonce));
    const settled = out.payout !== undefined;
    if (settled && (!Number.isSafeInteger(out.payout) || out.payout! < 0)) throw new RangeError('invalid payout');

    if (settled && out.payout! > 0) {
      await wallet.credit(c, { userId: p.userId, amount: out.payout!, key: `win:${round.id}`, reason: `${round.game}:win` });
    }
    const up = await c.query(
      `UPDATE game_rounds SET state=$2, status=$3, payout=$4, settled_at=CASE WHEN $5 THEN now() END WHERE id=$1 RETURNING *`,
      [round.id, JSON.stringify(out.state), settled ? 'settled' : 'open', out.payout ?? 0, settled]);
    await audit(c, round.id, p.userId, settled ? 'round_settled' : 'round_step', { payout: out.payout ?? null });
    return toRound(up.rows[0]);
  });
}
