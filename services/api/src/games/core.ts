// Shared wallet / round helpers for every game. Moved verbatim out of play.ts so that play.ts (classic games) and
// arcadePlay.ts (Limbo, Hi-Lo, Rock Paper Scissors) use exactly the same debit, credit, refund and idempotency code.
import type { PoolClient } from "pg";
import { withTx, HttpError } from "../db.js";
import type * as E from "./engine.js";

export const money = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

export const tx = <T>(fn: (c: PoolClient) => Promise<T>): Promise<T> =>
  withTx(fn, { duplicateMessage: "Finish your open round first" });

export async function settings(c: PoolClient, game: string) {
  const s = await c.query("select rtp, min_bet, max_bet from game_settings where game_id = $1", [game]);
  if (!s.rowCount) throw new HttpError(404, "Game not found");
  const r = await c.query("select key, value from risk_limits where key in ('max_bet','max_payout_per_bet')");
  const lim: Record<string, number> = Object.fromEntries(r.rows.map((x) => [x.key, Number(x.value)]));
  return {
    rtp: Number(s.rows[0].rtp),
    minBet: Number(s.rows[0].min_bet),
    maxBet: Math.min(Number(s.rows[0].max_bet), lim.max_bet),
    maxPayout: lim.max_payout_per_bet,
  };
}

export function checkBet(amount: number, s: { minBet: number; maxBet: number }) {
  if (amount < s.minBet || amount > s.maxBet)
    throw new HttpError(400, `Bet must be between ${s.minBet} and ${s.maxBet}`);
}

// ledgerKey: a round that takes a second stake (Three Card Poker "Play") passes its own unique key.
export async function debit(c: PoolClient, userId: string, amount: number, roundId: string, ledgerKey = "bet:" + roundId) {
  const w = await c.query("select balance from wallets where user_id = $1 for update", [userId]);
  if (!w.rowCount || Number(w.rows[0].balance) < amount) throw new HttpError(402, "Not enough coins");
  await c.query(
    `update wallets
     set balance = balance - $2,
         bonus_wagering_remaining = case
           when balance - $2 <= 0 then 0
           else greatest(0, bonus_wagering_remaining - $2)
         end,
         bonus_balance = case
           when balance - $2 <= 0 or bonus_wagering_remaining - $2 <= 0 then 0
           else least(bonus_balance, balance - $2)
         end
     where user_id = $1`,
    [userId, amount],
  );
  await c.query(
    `insert into ledger(from_user, to_user, amount, type, ref_id, idempotency_key, created_by)
     values ($1, null, $2, 'bet', $3, $4, $1)`, [userId, amount, roundId, ledgerKey]);
}

export async function credit(c: PoolClient, userId: string, amount: number, roundId: string) {
  if (amount <= 0) return;
  await c.query("update wallets set balance = balance + $2 where user_id = $1", [userId, amount]);
  await c.query(
    `insert into ledger(from_user, to_user, amount, type, ref_id, idempotency_key, created_by)
     values (null, $1, $2, 'win', $3, $4, $1)`, [userId, amount, roundId, "win:" + roundId]);
}

// A voided round (player never played) gives the stake back as a 'refund', which does NOT count as wagered turnover.
export async function refundVoidedBet(c: PoolClient, userId: string, amount: number, roundId: string) {
  if (amount <= 0) return;
  await c.query("update wallets set balance = balance + $2 where user_id = $1", [userId, amount]);
  await c.query(
    `insert into ledger(from_user, to_user, amount, type, ref_id, idempotency_key, created_by)
     values (null, $1, $2, 'refund', $3, $4, $1)`, [userId, amount, roundId, "void:" + roundId]);
}

export const balanceOf = async (c: PoolClient, userId: string) =>
  (await c.query("select balance from wallets where user_id = $1", [userId])).rows[0].balance as string;

export async function findIdempotent(c: PoolClient, userId: string, key?: string) {
  if (!key) return null;
  const q = await c.query(
    "select id, game_id, bet, payout, multiplier, status, result, round_proof, response_payload, state from game_rounds where user_id = $1 and idempotency_key = $2 for update",
    [userId, key],
  );
  return q.rowCount ? q.rows[0] : null;
}

export async function lockOpenRound(c: PoolClient, userId: string, roundId: string, game: string) {
  const q = await c.query(
    "select * from game_rounds where id = $1 and user_id = $2 and game_id = $3 for update",
    [roundId, userId, game]);
  if (!q.rowCount) throw new HttpError(404, "Round not found");
  if (q.rows[0].status !== "open") throw new HttpError(400, "Round already finished");
  return q.rows[0];
}

export async function finish(
  c: PoolClient,
  round: any,
  status: E.RoundStatus,
  payout: number,
  multiplier: number,
  state: any,
  result: any,
  proof?: E.RoundProof,
  responsePayload?: any,
) {
  await c.query(
    `update game_rounds
     set status = $2, payout = $3, multiplier = $4, state = $5, result = $6,
         round_proof = coalesce($7::jsonb, round_proof),
         response_payload = coalesce($8::jsonb, response_payload),
         settled_at = now()
     where id = $1`,
    [
      round.id,
      status,
      payout,
      multiplier,
      state,
      result,
      proof ? JSON.stringify(proof) : null,
      responsePayload ? JSON.stringify(responsePayload) : null,
    ],
  );
}



// Takes the player's wallet row lock first. Every arcade action starts here, so the lock order is always
// wallet -> round and a double tap waits for the first request instead of racing it (no deadlocks, no double charge).
export async function lockWallet(c: PoolClient, userId: string) {
  await c.query("select balance from wallets where user_id = $1 for update", [userId]);
}

// Any round of this player and game, open or finished, locked for the rest of the transaction.
export async function lockRound(c: PoolClient, userId: string, roundId: string, game: string) {
  const q = await c.query(
    "select * from game_rounds where id = $1 and user_id = $2 and game_id = $3 for update",
    [roundId, userId, game]);
  if (!q.rowCount) throw new HttpError(404, "Round not found");
  return q.rows[0];
}
