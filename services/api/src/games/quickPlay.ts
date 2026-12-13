// Server-authoritative play for Keno, Tower, Stairs and Scratch.
//
// Every bet runs in ONE PostgreSQL transaction and always in the same lock order: wallet row first, then game round.
//   debit (ledger 'bet' = wagered turnover)  ->  server-side draw  ->  credit (ledger 'win')  ->  settle round row.
// Ledger keys 'bet:<roundId>' / 'win:<roundId>' / 'void:<roundId>' are unique, so a settlement can never be written
// twice. A client idempotencyKey (unique per player in game_rounds) makes retries and double taps return the stored
// result instead of charging again. Nothing random or monetary ever comes from the client. Every payout is capped at
// the published max payout (risk_limits.max_payout_per_bet). Kill switch: DISABLED_GAMES="keno,tower,stairs,scratch".
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError, pool } from "../db.js";
import * as E from "./engine.js";
import * as A from "./arcade.js";
import * as Q from "./quick.js";
import { assertCanPlay } from "../rg/rg.js";
import { money, tx, settings, checkBet, debit, credit, refundVoidedBet, balanceOf, findIdempotent, finish, lockWallet, lockRound } from "./core.js";

const keyConflict = () =>
  new HttpError(409, "This request key was already used for a different bet", "IDEMPOTENCY_CONFLICT");

// =====================================================================================
// Instant games: Keno and Scratch (one request = one settled round)
// =====================================================================================
type InstantGame = "keno" | "scratch";
type InstantParams = { picks: number[]; risk: Q.KenoRisk } | { size: Q.ScratchSize };
type Draw = (rtp: number, seed: string, roundId: string) => { multiplier: number; detail: Record<string, unknown> };

// The stored result of an earlier request with the same idempotency key. Never charges again.
async function dedupInstant(c: PoolClient, userId: string, ex: any, game: InstantGame, amount: number, params: InstantParams) {
  const sameParams = JSON.stringify(A.canonical(ex.state ?? null)) === JSON.stringify(A.canonical(params));
  if (ex.game_id !== game || Number(ex.bet) !== amount || !sameParams || !ex.response_payload) throw keyConflict();
  return { ...ex.response_payload, balance: await balanceOf(c, userId), deduplicated: true };
}

async function runInstantOnce(
  userId: string, game: InstantGame, amount: number, params: InstantParams, draw: Draw, idempotencyKey?: string,
) {
  return tx(async (c) => {
    await lockWallet(c, userId); // a concurrent duplicate waits here, then finds the first request's committed round
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return dedupInstant(c, userId, ex, game, amount, params);

    const s = await settings(c, game);
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed } = A.createRoundSeed();
    const out = draw(s.rtp, seed, roundId);
    const payout = Math.min(money(amount * out.multiplier), s.maxPayout); // published max win
    await credit(c, userId, payout, roundId);

    const status = E.roundStatus(payout, amount);
    const outcome = A.canonical(out.detail);
    const proof = Q.signQuickProof(seed, roundId, game, outcome, s.rtp);
    const payload = {
      roundId,
      game,
      bet: amount,
      status,
      won: status === "won",
      push: status === "push",
      multiplier: out.multiplier,
      payout,
      outcome,
      ...outcome,
      proof,
      balance: await balanceOf(c, userId),
    };
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, payout, multiplier, status, state, result, rtp_used, idempotency_key, round_proof, response_payload, settled_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12::jsonb,$13::jsonb, now())`,
      [roundId, userId, game, amount, payout, out.multiplier, status, JSON.stringify(params), JSON.stringify(outcome),
        s.rtp, idempotencyKey ?? null, JSON.stringify(proof), JSON.stringify(payload)],
    );
    return payload;
  });
}

// Two identical requests at the same moment: the second waits on the wallet lock and then returns the first result.
// If a unique-index race still slips through, the loser rolls back completely and gets the winner's stored result.
async function runInstant(
  userId: string, game: InstantGame, amount: number, params: InstantParams, draw: Draw, idempotencyKey?: string,
) {
  try {
    return await runInstantOnce(userId, game, amount, params, draw, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? dedupInstant(c, userId, ex, game, amount, params) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

export const playKeno = async (userId: string, amount: number, picks: number[], risk: Q.KenoRisk, idempotencyKey?: string) => {
  if (!Q.isKenoPicks(picks)) throw new HttpError(400, "Pick 1 to 10 different numbers from 1 to 40");
  if (!Q.isKenoRisk(risk)) throw new HttpError(400, "Risk must be low, medium or high");
  const sorted = [...picks].sort((a, b) => a - b);
  return runInstant(userId, "keno", amount, { picks: sorted, risk }, (rtp, seed, id) => Q.keno(rtp, sorted, risk, seed, id), idempotencyKey);
};

export const playScratch = async (userId: string, amount: number, size: Q.ScratchSize, idempotencyKey?: string) => {
  if (!Q.isScratchSize(size)) throw new HttpError(400, "Card size must be 3 or 4");
  return runInstant(userId, "scratch", amount, { size }, (rtp, seed, id) => Q.scratch(rtp, size, seed, id), idempotencyKey);
};

// =====================================================================================
// Tower and Stairs (multi-step round: start -> pick / step ... -> cash out or bust)
// =====================================================================================
const climbState = (r: any): Q.ClimbState => r.state;
const openView = (r: any, st: Q.ClimbState, balance?: string | number) =>
  Q.climbOpenView({ roundId: r.id, game: r.game_id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: st, balance });

// Finishes the round: ledger credit, proof with the revealed seed (and the whole hidden layout), final response stored
// for idempotent retries. An abandoned round without a single safe step is refunded as 'refund' (not wagered turnover).
async function climbSettle(c: PoolClient, r: any, st: Q.ClimbState, end: Q.ClimbEnd, key?: string) {
  const game = r.game_id as Q.ClimbGame;
  const s = await settings(c, game);
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const bet = Number(r.bet);

  let payout = 0;
  let mult = 0;
  let status: E.RoundStatus = "lost";
  if (end === "expired" && st.wins === 0) {
    await refundVoidedBet(c, userId, bet, r.id);
    payout = bet;
    mult = 1;
    status = "push";
  } else if (end !== "bust") {
    mult = Q.climbMultiplier(game, rtp, st.mode, st.wins);
    payout = Math.min(money(bet * mult), s.maxPayout); // published max win
    await credit(c, userId, payout, r.id);
    status = E.roundStatus(payout, bet);
  }

  const outcome = A.canonical(Q.climbOutcome(game, st.seed, r.id, st, end));
  const proof = Q.signQuickProof(st.seed, r.id, game, outcome, rtp);
  const payload = {
    roundId: r.id,
    game,
    bet,
    status,
    won: status === "won",
    push: status === "push",
    multiplier: mult,
    payout,
    outcome,
    ...outcome,
    proof,
    balance: await balanceOf(c, userId),
  };
  if (key) st.last = { key, payload };
  await finish(c, r, status, payout, mult, st, outcome, proof, payload);
  return payload;
}

// Saves an open round after a safe step.
async function climbSave(c: PoolClient, r: any, st: Q.ClimbState, key?: string) {
  const view = { ...openView(r, st), safe: true };
  if (key) st.last = { key, payload: view };
  await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
  return view;
}

async function climbDedupStart(c: PoolClient, userId: string, ex: any, game: Q.ClimbGame, amount: number, mode: string) {
  if (ex.game_id !== game || Number(ex.bet) !== amount || ex.state?.mode !== mode) throw keyConflict();
  const bal = await balanceOf(c, userId);
  if (ex.status === "open") {
    const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
    return { ...openView({ id: ex.id, game_id: game, bet: ex.bet, rtp_used: q.rows[0].rtp_used }, ex.state, bal), deduplicated: true };
  }
  return { ...ex.response_payload, balance: bal, deduplicated: true };
}

async function climbStartOnce(userId: string, game: Q.ClimbGame, amount: number, mode: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return climbDedupStart(c, userId, ex, game, amount, mode);

    const s = await settings(c, game);
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed, seedHash } = A.createRoundSeed();
    const state: Q.ClimbState = { seed, seedHash, mode, wins: 0, picks: [] };
    const payload = Q.climbOpenView({ roundId, game, bet: amount, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open Tower / Stairs round impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,$3,$4,'open',$5::jsonb,$6,$7,$8::jsonb)`,
      [roundId, userId, game, amount, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

async function climbStart(userId: string, game: Q.ClimbGame, amount: number, mode: string, idempotencyKey?: string) {
  try {
    return await climbStartOnce(userId, game, amount, mode, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? climbDedupStart(c, userId, ex, game, amount, mode) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

export const towerStart = async (userId: string, amount: number, difficulty: Q.TowerDifficulty, idempotencyKey?: string) => {
  if (!Q.isTowerDifficulty(difficulty)) throw new HttpError(400, "Difficulty must be easy, medium, hard or expert");
  return climbStart(userId, "tower", amount, difficulty, idempotencyKey);
};
export const stairsStart = async (userId: string, amount: number, risk: Q.StairsRisk, idempotencyKey?: string) => {
  if (!Q.isStairsRisk(risk)) throw new HttpError(400, "Risk must be low, medium or high");
  return climbStart(userId, "stairs", amount, risk, idempotencyKey);
};

// One safe-or-bust step. `expect` is the step / row number the player is looking at: if the round has moved on (a lost
// answer, a double tap) the current state is returned with stale=true and nothing is played, so a stray tap can never
// land on the wrong row. `tile` is the Tower tile (ignored by Stairs). The outcome is fixed by the round seed, so it
// cannot depend on the tile or on the moment of the request.
async function climbStep(userId: string, game: Q.ClimbGame, roundId: string, expect: number, tile: number | undefined, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, game);
    const st = climbState(r);
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (expect !== st.wins) return { ...openView(r, st, await balanceOf(c, userId)), stale: true };

    if (game === "tower") {
      const { cols } = Q.TOWER_CFG[st.mode as Q.TowerDifficulty];
      if (!Number.isInteger(tile) || tile! < 0 || tile! >= cols) throw new HttpError(400, "That tile does not exist");
      const busts = Q.towerRowBusts(st.seed, r.id, st.wins, st.mode as Q.TowerDifficulty);
      st.picks.push(tile!);
      if (busts.includes(tile!)) return climbSettle(c, r, st, "bust", idempotencyKey);
    } else if (!Q.stairsStepSafe(st.seed, r.id, st.wins, st.mode as Q.StairsRisk)) {
      return climbSettle(c, r, st, "bust", idempotencyKey);
    }
    st.wins++;

    // At the top, or at the published max win, the round cashes out by itself: no more risk, no clamped odds.
    const s = await settings(c, game);
    const potential = money(Number(r.bet) * Q.climbMultiplier(game, Number(r.rtp_used), st.mode, st.wins));
    if (st.wins >= Q.climbMaxWins(game, st.mode)) return climbSettle(c, r, st, "top", idempotencyKey);
    if (potential >= s.maxPayout) return climbSettle(c, r, st, "cap", idempotencyKey);
    return climbSave(c, r, st, idempotencyKey);
  });
}

export const towerPick = (userId: string, roundId: string, row: number, tile: number, idempotencyKey?: string) =>
  climbStep(userId, "tower", roundId, row, tile, idempotencyKey);
export const stairsStep = (userId: string, roundId: string, step: number, idempotencyKey?: string) =>
  climbStep(userId, "stairs", roundId, step, undefined, idempotencyKey);

export async function climbCashout(userId: string, game: Q.ClimbGame, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, game);
    const st = climbState(r);
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (!st.wins) throw new HttpError(400, "Clear at least one step first");
    return climbSettle(c, r, st, "cashout", idempotencyKey);
  });
}
export const towerCashout = (userId: string, roundId: string, idempotencyKey?: string) => climbCashout(userId, "tower", roundId, idempotencyKey);
export const stairsCashout = (userId: string, roundId: string, idempotencyKey?: string) => climbCashout(userId, "stairs", roundId, idempotencyKey);

// Used by play.ts: GET /games/active (resume after reload) and the abandoned-round sweep.
export const quickResume = (r: any) => openView(r, climbState(r));

// Abandoned round (caller holds the wallet and round locks): cashed out at the multiplier reached, or refunded if nothing was cleared.
export async function quickExpire(c: PoolClient, r: any): Promise<"cashedOut" | "refunded"> {
  const st = climbState(r);
  await climbSettle(c, r, st, "expired");
  return st.wins ? "cashedOut" : "refunded";
}

// =====================================================================================
// Verification of a finished round (own rounds only). Returns null when the round is not a quick game,
// so the caller can fall back to the older verifier. Re-derives the outcome from the revealed seed.
// =====================================================================================
export async function verifyQuickRound(userId: string, roundId: string) {
  const q = await pool.query(
    "select id, game_id, status, result, rtp_used, round_proof from game_rounds where id = $1 and user_id = $2",
    [roundId, userId],
  );
  if (!q.rowCount || !Q.isQuickGame(q.rows[0].game_id)) return null;
  const r = q.rows[0];
  if (r.status === "open" || !r.round_proof) throw new HttpError(400, "The seed is revealed when the round finishes");
  const proof = r.round_proof as E.RoundProof;
  const proofValid = Q.verifyQuickProof(proof, r.game_id, r.result);
  const outcomeRecomputed = Q.recomputeQuick(r.game_id, proof.seed, roundId, Number(r.rtp_used), r.result);
  return {
    roundId,
    game: r.game_id as string,
    status: r.status as string,
    verified: proofValid && outcomeRecomputed,
    proofValid,          // seedHash = sha256(seed) and the HMAC over the canonical outcome match
    outcomeRecomputed,   // every random value in the outcome is what the revealed seed produces
    proof,
    outcome: r.result,
  };
}
