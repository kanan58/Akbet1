// Server-authoritative play for Road Cross (start -> advance lane by lane ... -> cash out, clear every lane, or get hit).
//
// Same transaction rules as Tank and Hi-Lo: wallet row first, then the round; ledger 'bet' on start, 'win' on settlement (or 'refund'
// for an abandoned round that never cleared a lane); one open round per player and game (one_open_round index); the payout percent
// is the game_settings rtp frozen into rtp_used when the round starts, so a later change by the super admin never touches open rounds.
// Every action takes an idempotency key: a retried request returns the stored answer and can never play two lanes or pay twice.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError } from "../db.js";
import * as E from "./engine.js";
import * as A from "./arcade.js";
import * as R from "./roadCross.js";
import { assertCanPlay } from "../rg/rg.js";
import { money, tx, settings, checkBet, debit, credit, refundVoidedBet, balanceOf, findIdempotent, finish, lockWallet, lockRound } from "./core.js";

const GAME = "roadcross";
const keyConflict = () => new HttpError(409, "This request key was already used for a different bet", "IDEMPOTENCY_CONFLICT");

async function roadSettle(c: PoolClient, r: any, st: R.RoadState, end: R.RoadEnd, key?: string) {
  const s = await settings(c, GAME);
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const bet = Number(r.bet);

  let payout = 0;
  let status: E.RoundStatus = "lost";
  const mult = R.roadSettledMultiplier(rtp, st.risk, end, st.lane);
  if (end === "expired" && st.lane === 0) {
    // The player never crossed a lane: the stake goes back as a 'refund' (not counted as wagered turnover).
    await refundVoidedBet(c, userId, bet, r.id);
    payout = bet;
    status = "push";
  } else if (end !== "loss") {
    payout = Math.min(money(bet * mult), s.maxPayout);
    await credit(c, userId, payout, r.id);
    status = E.roundStatus(payout, bet);
  }

  const outcome = A.canonical({ risk: st.risk, steps: st.steps, cleared: st.lane, end, multiplier: mult });
  const proof = A.signArcadeProof(st.seed, r.id, GAME, outcome, rtp);
  const payload = {
    roundId: r.id,
    game: GAME,
    bet,
    status,
    won: status === "won",
    push: status === "push",
    payout,
    lanes: R.ROAD_LANES,
    outcome,
    ...outcome,
    proof,
    balance: await balanceOf(c, userId),
  };
  if (key) st.last = { key, payload };
  await finish(c, r, status, payout, mult, st, outcome, proof, payload);
  return payload;
}

async function roadDedupStart(c: PoolClient, userId: string, ex: any, amount: number, risk: R.RoadRisk) {
  if (ex.game_id !== GAME || Number(ex.bet) !== amount || ex.state?.risk !== risk) throw keyConflict();
  const bal = await balanceOf(c, userId);
  if (ex.status === "open") {
    const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
    return { ...R.roadOpenView({ roundId: ex.id, bet: Number(ex.bet), rtp: Number(q.rows[0].rtp_used), state: ex.state, balance: bal }), deduplicated: true };
  }
  return { ...ex.response_payload, balance: bal, deduplicated: true };
}

async function roadStartOnce(userId: string, amount: number, risk: R.RoadRisk, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return roadDedupStart(c, userId, ex, amount, risk);

    const s = await settings(c, GAME);
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed, seedHash } = A.createRoundSeed();
    const state: R.RoadState = { seed, seedHash, risk, lane: 0, steps: [] };
    const payload = R.roadOpenView({ roundId, bet: amount, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open round impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,$3,$4,'open',$5::jsonb,$6,$7,$8::jsonb)`,
      [roundId, userId, GAME, amount, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function roadStart(userId: string, amount: number, risk: unknown, idempotencyKey?: string) {
  if (!R.isRoadRisk(risk)) throw new HttpError(400, "Unknown risk level");
  try {
    return await roadStartOnce(userId, amount, risk, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? roadDedupStart(c, userId, ex, amount, risk) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

// Crosses the next lane. Its roll is fixed by the round seed (lane number = nonce), so it cannot depend on when or how often this is called.
export async function roadAdvance(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, GAME);
    const st: R.RoadState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");

    const lane = st.lane + 1;
    if (lane > R.ROAD_LANES) throw new HttpError(400, "Every lane is already crossed");
    const win = R.roadSurvives(st.seed, r.id, st.risk, lane);
    st.steps.push({ lane, win });
    if (!win) return roadSettle(c, r, st, "loss", idempotencyKey);

    st.lane = lane;
    if (lane >= R.ROAD_LANES) return roadSettle(c, r, st, "clear", idempotencyKey);
    const s = await settings(c, GAME);
    // At the published max win the round cashes out by itself: no more risk, no clamped odds.
    if (money(Number(r.bet) * R.roadMultiplier(Number(r.rtp_used), st.risk, lane)) >= s.maxPayout) return roadSettle(c, r, st, "cap", idempotencyKey);

    const view = R.roadOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: st });
    if (idempotencyKey) st.last = { key: idempotencyKey, payload: view };
    await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
    return { ...view, balance: await balanceOf(c, userId) };
  });
}

export async function roadCashout(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, GAME);
    const st: R.RoadState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (st.lane < 1) throw new HttpError(400, "Cross at least one lane first");
    return roadSettle(c, r, st, "cashout", idempotencyKey);
  });
}

// Used by play.ts: GET /games/active (resume after reload) and the abandoned-round sweep.
export const roadResume = (r: any) =>
  R.roadOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: r.state });

// Abandoned round (caller holds the round lock): cashed out at the lane reached, or refunded if no lane was crossed.
export async function roadExpire(c: PoolClient, r: any): Promise<"cashedOut" | "refunded"> {
  const st: R.RoadState = r.state;
  await roadSettle(c, r, st, "expired");
  return st.lane ? "cashedOut" : "refunded";
}
