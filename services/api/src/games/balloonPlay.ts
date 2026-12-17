// Server-authoritative play for Balloon (start -> pump ... -> cash out, fill the balloon completely, or pop it).
//
// Same transaction rules as Road Cross, Tank and Hi-Lo: wallet row first, then the round; ledger 'bet' on start, 'win' on settlement
// (or 'refund' for an abandoned round that was never pumped); one open round per player and game (one_open_round index); the payout
// percent is the game_settings rtp frozen into rtp_used when the round starts, so a later change by the super admin never touches open
// rounds. Every action takes an idempotency key: a retried request returns the stored answer and can never pump twice or pay twice.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError } from "../db.js";
import * as E from "./engine.js";
import * as A from "./arcade.js";
import * as B from "./balloon.js";
import { assertCanPlay } from "../rg/rg.js";
import { money, tx, settings, checkBet, debit, credit, refundVoidedBet, balanceOf, findIdempotent, finish, lockWallet, lockRound } from "./core.js";

const GAME = "balloon";
const keyConflict = () => new HttpError(409, "This request key was already used for a different bet", "IDEMPOTENCY_CONFLICT");

async function balloonSettle(c: PoolClient, r: any, st: B.BalloonState, end: B.BalloonEnd, key?: string) {
  const s = await settings(c, GAME);
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const bet = Number(r.bet);

  let payout = 0;
  let status: E.RoundStatus = "lost";
  const mult = B.balloonSettledMultiplier(st.risk, end, st.pumps);
  if (end === "expired" && st.pumps === 0) {
    // The balloon was never pumped: the stake goes back as a 'refund' (not counted as wagered turnover).
    await refundVoidedBet(c, userId, bet, r.id);
    payout = bet;
    status = "push";
  } else if (end !== "pop") {
    payout = Math.min(money(bet * mult), s.maxPayout);
    await credit(c, userId, payout, r.id);
    status = E.roundStatus(payout, bet);
  }

  // The seed reveals where the balloon would pop: on a pop it is the pump that did, on every other end the verifier recomputes it.
  const outcome = A.canonical({
    risk: st.risk, pumps: st.pumps, end, multiplier: mult, ...(end === "pop" ? { popAt: st.pumps + 1 } : {}),
  });
  const proof = A.signArcadeProof(st.seed, r.id, GAME, outcome, rtp);
  const payload = {
    roundId: r.id,
    game: GAME,
    bet,
    status,
    won: status === "won",
    push: status === "push",
    payout,
    maxPumps: B.balloonMaxPumps(st.risk),
    outcome,
    ...outcome,
    proof,
    balance: await balanceOf(c, userId),
  };
  if (key) st.last = { key, payload };
  await finish(c, r, status, payout, mult, st, outcome, proof, payload);
  return payload;
}

async function balloonDedupStart(c: PoolClient, userId: string, ex: any, amount: number, risk: B.BalloonRisk) {
  if (ex.game_id !== GAME || Number(ex.bet) !== amount || ex.state?.risk !== risk) throw keyConflict();
  const bal = await balanceOf(c, userId);
  if (ex.status === "open") {
    const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
    return { ...B.balloonOpenView({ roundId: ex.id, bet: Number(ex.bet), rtp: Number(q.rows[0].rtp_used), state: ex.state, balance: bal }), deduplicated: true };
  }
  return { ...ex.response_payload, balance: bal, deduplicated: true };
}

async function balloonStartOnce(userId: string, amount: number, risk: B.BalloonRisk, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return balloonDedupStart(c, userId, ex, amount, risk);

    const s = await settings(c, GAME);
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed, seedHash } = A.createRoundSeed();
    const state: B.BalloonState = { seed, seedHash, risk, pumps: 0 };
    const payload = B.balloonOpenView({ roundId, bet: amount, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open round impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,$3,$4,'open',$5::jsonb,$6,$7,$8::jsonb)`,
      [roundId, userId, GAME, amount, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function balloonStart(userId: string, amount: number, risk: unknown, idempotencyKey?: string) {
  if (!B.isBalloonRisk(risk)) throw new HttpError(400, "Unknown risk level");
  try {
    return await balloonStartOnce(userId, amount, risk, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? balloonDedupStart(c, userId, ex, amount, risk) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

// One pump. Whether the balloon survives is fixed by the round seed (the round's single roll against the chance of reaching this
// pump), so it cannot depend on when, how fast or how often this is called.
export async function balloonPump(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, GAME);
    const st: B.BalloonState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");

    const max = B.balloonMaxPumps(st.risk);
    const pump = st.pumps + 1;
    if (pump > max) throw new HttpError(400, "The balloon is already full");
    const rtp = Number(r.rtp_used);
    if (!B.balloonSurvives(st.seed, r.id, st.risk, rtp, pump)) return balloonSettle(c, r, st, "pop", idempotencyKey);

    st.pumps = pump;
    if (pump >= max) return balloonSettle(c, r, st, "clear", idempotencyKey);
    const s = await settings(c, GAME);
    // At the published max win the round cashes out by itself: no more risk, no clamped odds.
    if (money(Number(r.bet) * B.balloonMultiplier(st.risk, pump)) >= s.maxPayout) return balloonSettle(c, r, st, "cap", idempotencyKey);

    const view = B.balloonOpenView({ roundId: r.id, bet: Number(r.bet), rtp, state: st });
    if (idempotencyKey) st.last = { key: idempotencyKey, payload: view };
    await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
    return { ...view, balance: await balanceOf(c, userId) };
  });
}

export async function balloonCashout(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, GAME);
    const st: B.BalloonState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (st.pumps < 1) throw new HttpError(400, "Pump at least once first");
    return balloonSettle(c, r, st, "cashout", idempotencyKey);
  });
}

// Used by play.ts: GET /games/active (resume after reload) and the abandoned-round sweep.
export const balloonResume = (r: any) =>
  B.balloonOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: r.state });

// Abandoned round (caller holds the round lock): cashed out at the pump reached, or refunded if it was never pumped.
export async function balloonExpire(c: PoolClient, r: any): Promise<"cashedOut" | "refunded"> {
  const st: B.BalloonState = r.state;
  await balloonSettle(c, r, st, "expired");
  return st.pumps ? "cashedOut" : "refunded";
}
