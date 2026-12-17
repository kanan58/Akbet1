// Server-authoritative play for Limbo, Hi-Lo, Rock Paper Scissors, Keno and Scratch.
//
// Every bet runs in ONE PostgreSQL transaction and always in the same lock order: wallet row first, then game round.
//   debit (ledger 'bet' = wagered turnover)  ->  server-side draw  ->  credit (ledger 'win')  ->  settle round row.
// Ledger keys 'bet:<roundId>' / 'win:<roundId>' / 'void:<roundId>' are unique, so a settlement can never be written
// twice. A client idempotencyKey (unique per player in game_rounds) makes retries and double taps return the stored
// result instead of charging again. Nothing random or monetary ever comes from the client.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError, pool } from "../db.js";
import * as E from "./engine.js";
import * as A from "./arcade.js";
import { isPokerGame, verifyPokerRound } from "./poker.js";
import { assertCanPlay } from "../rg/rg.js";
import { money, tx, settings, checkBet, debit, credit, refundVoidedBet, balanceOf, findIdempotent, finish, lockWallet, lockRound } from "./core.js";

const keyConflict = () =>
  new HttpError(409, "This request key was already used for a different bet", "IDEMPOTENCY_CONFLICT");

// =====================================================================================
// Instant games: Limbo, Rock Paper Scissors, Keno and Scratch
// =====================================================================================
type InstantGame = "limbo" | "rps" | "keno" | "scratch";
type InstantParams = { target: number } | { pick: A.RpsPick } | { picks: number[] } | { picks: number[]; risk: A.KenoRisk } | Record<string, never>;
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
    const proof = A.signArcadeProof(seed, roundId, game, outcome, s.rtp);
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

export const playLimbo = async (userId: string, amount: number, target: number, idempotencyKey?: string) => {
  if (!A.isLimboTarget(target)) throw new HttpError(400, "Target must be between 1.10x and 100x");
  const t = Math.round(target * 100) / 100;
  return runInstant(userId, "limbo", amount, { target: t }, (rtp, seed, id) => A.limbo(rtp, t, seed, id), idempotencyKey);
};

export const playRps = async (userId: string, amount: number, pick: A.RpsPick, idempotencyKey?: string) => {
  if (!A.isRpsPick(pick)) throw new HttpError(400, "Pick rock, paper or scissors");
  return runInstant(userId, "rps", amount, { pick }, (rtp, seed, id) => A.rps(rtp, pick, seed, id), idempotencyKey);
};

// Keno: the player sends 1 - 10 different numbers from 1 - 40. With a risk level (classic / low / high) the server draws 20 numbers
// and pays from that risk's paytable. Without one the original game (10 drawn, one paytable) is played, so older clients keep working.
export const playKeno = async (userId: string, amount: number, picks: number[], idempotencyKey?: string, risk?: A.KenoRisk) => {
  if (!A.isKenoPicks(picks)) throw new HttpError(400, "Pick 1 to 10 different numbers from 1 to 40");
  if (risk !== undefined && !A.isKenoRisk(risk)) throw new HttpError(400, "Risk must be classic, low or high");
  const sorted = [...picks].sort((x, y) => x - y); // same picks in any order = same request
  if (risk === undefined) {
    return runInstant(userId, "keno", amount, { picks: sorted }, (rtp, seed, id) => A.keno(rtp, sorted, seed, id), idempotencyKey);
  }
  // risk is part of the idempotent request: the same key with another risk level is an IDEMPOTENCY_CONFLICT, never a second charge.
  return runInstant(userId, "keno", amount, { picks: sorted, risk }, (rtp, seed, id) => A.kenoV2(rtp, sorted, risk, seed, id), idempotencyKey);
};

// Scratch: no player input besides the bet; the server decides the card.
export const playScratch = async (userId: string, amount: number, idempotencyKey?: string) =>
  runInstant(userId, "scratch", amount, {}, (rtp, seed, id) => A.scratch(rtp, seed, id), idempotencyKey);

// =====================================================================================
// Hi-Lo (multi-step round: start -> guess / skip ... -> cash out or lose)
// =====================================================================================
type HiLoEnd = "loss" | "cashout" | "cap" | "expired";

// Finishes the round: ledger credit, proof with the revealed seed, final response stored for idempotent retries.
async function hiloSettle(c: PoolClient, r: any, st: A.HiLoState, end: HiLoEnd, key?: string) {
  const s = await settings(c, "hilo");
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const bet = Number(r.bet);

  let payout = 0;
  let mult = 0;
  let status: E.RoundStatus = "lost";
  if (end === "expired" && !st.chain.length) {
    // The player never won a guess: stake goes back as a 'refund' (not counted as wagered turnover).
    await refundVoidedBet(c, userId, bet, r.id);
    payout = bet;
    mult = 1;
    status = "push";
  } else if (end !== "loss") {
    mult = A.hiloMultiplier(rtp, st.chain);
    payout = Math.min(money(bet * mult), s.maxPayout);
    await credit(c, userId, payout, r.id);
    status = E.roundStatus(payout, bet);
  }

  const outcome = A.canonical({ cards: st.cards, steps: st.steps, wins: st.chain.length, ways: st.chain, end });
  const proof = A.signArcadeProof(st.seed, r.id, "hilo", outcome, rtp);
  const payload = {
    roundId: r.id,
    game: "hilo",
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

// Saves an open round after a skip or a winning guess.
async function hiloSave(c: PoolClient, r: any, st: A.HiLoState, key?: string) {
  const view = A.hiloOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: st });
  if (key) st.last = { key, payload: view };
  await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
  return view;
}

async function hiloDedupStart(c: PoolClient, userId: string, ex: any, amount: number) {
  if (ex.game_id !== "hilo" || Number(ex.bet) !== amount) throw keyConflict();
  const bal = await balanceOf(c, userId);
  if (ex.status === "open") {
    const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
    const view = A.hiloOpenView({ roundId: ex.id, bet: Number(ex.bet), rtp: Number(q.rows[0].rtp_used), state: ex.state, balance: bal });
    return { ...view, deduplicated: true };
  }
  return { ...ex.response_payload, balance: bal, deduplicated: true };
}

async function hiloStartOnce(userId: string, amount: number, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return hiloDedupStart(c, userId, ex, amount);

    const s = await settings(c, "hilo");
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed, seedHash } = A.createRoundSeed();
    const state: A.HiLoState = { seed, seedHash, cards: [A.hiloCard(seed, roundId, 0)], chain: [], steps: [], skips: 0 };
    const payload = A.hiloOpenView({ roundId, bet: amount, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open Hi-Lo round impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,'hilo',$3,'open',$4::jsonb,$5,$6,$7::jsonb)`,
      [roundId, userId, amount, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function hiloStart(userId: string, amount: number, idempotencyKey?: string) {
  try {
    return await hiloStartOnce(userId, amount, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? hiloDedupStart(c, userId, ex, amount) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

// action: "higher" | "lower" | "equal" bets on the next card; "skip" redraws the current card for free.
// The next card is fixed by the round seed (card index = number of cards already dealt), so it cannot depend on the guess.
export async function hiloGuess(userId: string, roundId: string, action: A.HiLoAction | "skip", idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, "hilo");
    const st: A.HiLoState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");

    const rtp = Number(r.rtp_used);
    const bet = Number(r.bet);
    const from = st.cards.length - 1;
    const cur = st.cards[from]!;

    if (action === "skip") {
      if (st.skips >= A.HILO_MAX_SKIPS) throw new HttpError(400, "No skips left in this round");
      st.cards.push(A.hiloCard(st.seed, r.id, st.cards.length));
      st.skips++;
      st.steps.push({ type: "skip", from, to: from + 1 });
      return hiloSave(c, r, st, idempotencyKey);
    }

    const ways = A.hiloWays(cur.rank, action);
    if (ways === 0) throw new HttpError(400, "That guess is not possible on this card");
    const next = A.hiloCard(st.seed, r.id, st.cards.length);
    st.cards.push(next);
    const win = A.hiloDirection(cur.rank, next.rank) === action;
    st.steps.push({ type: "guess", action, from, to: from + 1, win, ways });
    if (!win) return hiloSettle(c, r, st, "loss", idempotencyKey);

    st.chain.push(ways);
    const s = await settings(c, "hilo");
    const potential = money(bet * A.hiloMultiplier(rtp, st.chain));
    // At the published max win (or the chain limit) the round cashes out by itself: no more risk, no clamped odds.
    if (potential >= s.maxPayout || st.chain.length >= A.HILO_MAX_WINS) return hiloSettle(c, r, st, "cap", idempotencyKey);
    return hiloSave(c, r, st, idempotencyKey);
  });
}

export async function hiloCashout(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, "hilo");
    const st: A.HiLoState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (!st.chain.length) throw new HttpError(400, "Win at least one guess first");
    return hiloSettle(c, r, st, "cashout", idempotencyKey);
  });
}

// Used by play.ts: GET /games/active (resume after reload) and the abandoned-round sweep.
export const hiloResume = (r: any) =>
  A.hiloOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: r.state });

// Abandoned round (caller holds the round lock): cashed out at the multiplier reached, or refunded if nothing was won.
export async function hiloExpire(c: PoolClient, r: any): Promise<"cashedOut" | "refunded"> {
  const st: A.HiLoState = r.state;
  await hiloSettle(c, r, st, "expired");
  return st.chain.length ? "cashedOut" : "refunded";
}

// =====================================================================================
// Tank (multi-step round: start -> advance ... -> cash out, clear all stages, or lose)
// =====================================================================================
// Same transaction rules as Hi-Lo: wallet row first, then the round; ledger 'bet' on start, 'win' on settlement (or 'refund' for an
// abandoned round that never cleared a stage); one open Tank round per player (one_open_round index); the payout percent used is
// the game_settings rtp frozen into rtp_used when the round starts, so a later change by the super admin never touches open rounds.
async function tankSettle(c: PoolClient, r: any, st: A.TankState, end: A.TankEnd, key?: string) {
  const s = await settings(c, "tank");
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const bet = Number(r.bet);

  let payout = 0;
  let status: E.RoundStatus = "lost";
  const mult = A.tankSettledMultiplier(rtp, end, st.stage);
  if (end === "expired" && st.stage === 0) {
    // The player never cleared a stage: stake goes back as a 'refund' (not counted as wagered turnover).
    await refundVoidedBet(c, userId, bet, r.id);
    payout = bet;
    status = "push";
  } else if (end !== "loss") {
    payout = Math.min(money(bet * mult), s.maxPayout);
    await credit(c, userId, payout, r.id);
    status = E.roundStatus(payout, bet);
  }

  const outcome = A.canonical({ steps: st.steps, stages: st.stage, end, multiplier: mult });
  const proof = A.signArcadeProof(st.seed, r.id, "tank", outcome, rtp);
  const payload = {
    roundId: r.id,
    game: "tank",
    bet,
    status,
    won: status === "won",
    push: status === "push",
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

async function tankDedupStart(c: PoolClient, userId: string, ex: any, amount: number) {
  if (ex.game_id !== "tank" || Number(ex.bet) !== amount) throw keyConflict();
  const bal = await balanceOf(c, userId);
  if (ex.status === "open") {
    const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
    return { ...A.tankOpenView({ roundId: ex.id, bet: Number(ex.bet), rtp: Number(q.rows[0].rtp_used), state: ex.state, balance: bal }), deduplicated: true };
  }
  return { ...ex.response_payload, balance: bal, deduplicated: true };
}

async function tankStartOnce(userId: string, amount: number, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return tankDedupStart(c, userId, ex, amount);

    const s = await settings(c, "tank");
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed, seedHash } = A.createRoundSeed();
    const state: A.TankState = { seed, seedHash, stage: 0, steps: [] };
    const payload = A.tankOpenView({ roundId, bet: amount, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open Tank round impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,'tank',$3,'open',$4::jsonb,$5,$6,$7::jsonb)`,
      [roundId, userId, amount, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function tankStart(userId: string, amount: number, idempotencyKey?: string) {
  try {
    return await tankStartOnce(userId, amount, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? tankDedupStart(c, userId, ex, amount) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

// Plays the next stage. Its roll is fixed by the round seed (stage number = nonce), so it cannot depend on when or how often this is called.
export async function tankAdvance(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, "tank");
    const st: A.TankState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");

    const stage = st.stage + 1;
    if (stage > A.TANK_STAGES) throw new HttpError(400, "All stages are cleared");
    const win = A.tankSurvives(st.seed, r.id, stage);
    st.steps.push({ stage, win });
    if (!win) return tankSettle(c, r, st, "loss", idempotencyKey);

    st.stage = stage;
    if (stage >= A.TANK_STAGES) return tankSettle(c, r, st, "clear", idempotencyKey);
    const s = await settings(c, "tank");
    // At the published max win the round cashes out by itself: no more risk, no clamped odds.
    if (money(Number(r.bet) * A.tankMultiplier(Number(r.rtp_used), stage)) >= s.maxPayout) return tankSettle(c, r, st, "cap", idempotencyKey);

    const view = A.tankOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: st });
    if (idempotencyKey) st.last = { key: idempotencyKey, payload: view };
    await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
    return { ...view, balance: await balanceOf(c, userId) };
  });
}

export async function tankCashout(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, "tank");
    const st: A.TankState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (st.stage < 1) throw new HttpError(400, "Clear at least one stage first");
    return tankSettle(c, r, st, "cashout", idempotencyKey);
  });
}

// Used by play.ts: GET /games/active (resume after reload) and the abandoned-round sweep.
export const tankResume = (r: any) =>
  A.tankOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: r.state });

// Abandoned round (caller holds the round lock): cashed out at the stage reached, or refunded if no stage was cleared.
export async function tankExpire(c: PoolClient, r: any): Promise<"cashedOut" | "refunded"> {
  const st: A.TankState = r.state;
  await tankSettle(c, r, st, "expired");
  return st.stage ? "cashedOut" : "refunded";
}

// =====================================================================================
// Towers (multi-step round: start -> pick a tile per row ... -> cash out, clear all rows, or hit a trap)
// =====================================================================================
// Same transaction rules as Tank: wallet row first, then the round; ledger 'bet' on start, 'win' on settlement (or 'refund' for an
// abandoned round that never cleared a row); one open Towers round per player (one_open_round index); the payout percent used is the
// game_settings rtp frozen into rtp_used when the round starts. The row being played is always st.stage (the server's counter): the
// client only sends the tile, which is compared with the traps the committed seed already chose for that row.
async function towersSettle(c: PoolClient, r: any, st: A.TowersState, end: A.TowersEnd, key?: string) {
  const s = await settings(c, "towers");
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const bet = Number(r.bet);

  let payout = 0;
  let status: E.RoundStatus = "lost";
  const mult = A.towersSettledMultiplier(rtp, st.level, end, st.stage);
  if (end === "expired" && st.stage === 0) {
    // The player never cleared a row: stake goes back as a 'refund' (not counted as wagered turnover).
    await refundVoidedBet(c, userId, bet, r.id);
    payout = bet;
    status = "push";
  } else if (end !== "loss") {
    payout = Math.min(money(bet * mult), s.maxPayout);
    await credit(c, userId, payout, r.id);
    status = E.roundStatus(payout, bet);
  }

  const outcome = A.canonical({ level: st.level, picks: st.picks, cleared: st.stage, end, multiplier: mult, layout: A.towersLayout(st.seed, r.id, st.level) });
  const proof = A.signArcadeProof(st.seed, r.id, "towers", outcome, rtp);
  const payload = {
    roundId: r.id,
    game: "towers",
    bet,
    status,
    won: status === "won",
    push: status === "push",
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

async function towersDedupStart(c: PoolClient, userId: string, ex: any, amount: number, level: A.TowersLevel) {
  if (ex.game_id !== "towers" || Number(ex.bet) !== amount || ex.state?.level !== level) throw keyConflict();
  const bal = await balanceOf(c, userId);
  if (ex.status === "open") {
    const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
    return { ...A.towersOpenView({ roundId: ex.id, bet: Number(ex.bet), rtp: Number(q.rows[0].rtp_used), state: ex.state, balance: bal }), deduplicated: true };
  }
  return { ...ex.response_payload, balance: bal, deduplicated: true };
}

async function towersStartOnce(userId: string, amount: number, level: A.TowersLevel, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return towersDedupStart(c, userId, ex, amount, level);

    const s = await settings(c, "towers");
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const { seed, seedHash } = A.createRoundSeed();
    const state: A.TowersState = { seed, seedHash, level, stage: 0, picks: [] };
    const payload = A.towersOpenView({ roundId, bet: amount, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open Towers round impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,'towers',$3,'open',$4::jsonb,$5,$6,$7::jsonb)`,
      [roundId, userId, amount, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function towersStart(userId: string, amount: number, level: A.TowersLevel, idempotencyKey?: string) {
  if (!A.isTowersLevel(level)) throw new HttpError(400, "Unknown difficulty");
  try {
    return await towersStartOnce(userId, amount, level, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? towersDedupStart(c, userId, ex, amount, level) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

// Plays the next row with the tile the player picked. Whether it is a trap was fixed by the round seed (row number = nonce), so it
// cannot depend on when or how often this is called, and the client cannot choose which row is played.
export async function towersPick(userId: string, roundId: string, tile: number, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, "towers");
    const st: A.TowersState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");

    const row = st.stage;
    if (row >= A.TOWERS_ROWS) throw new HttpError(400, "The tower is already cleared");
    const { width } = A.TOWERS_LEVELS[st.level];
    if (!Number.isInteger(tile) || tile < 0 || tile >= width) throw new HttpError(400, `Pick a tile from 1 to ${width}`);
    const safe = !A.towersTraps(st.seed, r.id, st.level, row).includes(tile);
    st.picks.push({ row, tile, safe });
    if (!safe) return towersSettle(c, r, st, "loss", idempotencyKey);

    st.stage = row + 1;
    if (st.stage >= A.TOWERS_ROWS) return towersSettle(c, r, st, "clear", idempotencyKey);
    const s = await settings(c, "towers");
    // At the published max win the round cashes out by itself: no more risk, no clamped odds.
    if (money(Number(r.bet) * A.towersMultiplier(Number(r.rtp_used), st.level, st.stage)) >= s.maxPayout) return towersSettle(c, r, st, "cap", idempotencyKey);

    const view = A.towersOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: st });
    if (idempotencyKey) st.last = { key: idempotencyKey, payload: view };
    await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
    return { ...view, balance: await balanceOf(c, userId) };
  });
}

export async function towersCashout(userId: string, roundId: string, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, "towers");
    const st: A.TowersState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      return { ...(st.last.payload as object), balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");
    if (st.stage < 1) throw new HttpError(400, "Clear at least one row first");
    return towersSettle(c, r, st, "cashout", idempotencyKey);
  });
}

// Used by play.ts: GET /games/active (resume after reload) and the abandoned-round sweep.
export const towersResume = (r: any) =>
  A.towersOpenView({ roundId: r.id, bet: Number(r.bet), rtp: Number(r.rtp_used), state: r.state });

// Abandoned round (caller holds the round lock): cashed out at the row reached, or refunded if no row was cleared.
export async function towersExpire(c: PoolClient, r: any): Promise<"cashedOut" | "refunded"> {
  const st: A.TowersState = r.state;
  await towersSettle(c, r, st, "expired");
  return st.stage ? "cashedOut" : "refunded";
}

// =====================================================================================
// Verification of a finished round (own rounds only). Re-derives the outcome from the revealed seed (Mines, Limbo, Hi-Lo, RPS, Keno, Scratch, Tank, both poker games).
// =====================================================================================
export async function verifyArcadeRound(userId: string, roundId: string) {
  const q = await pool.query(
    "select id, game_id, status, result, rtp_used, round_proof, bet, payout, multiplier, (state->>'derived') = 'true' as derived from game_rounds where id = $1 and user_id = $2",
    [roundId, userId],
  );
  if (!q.rowCount) throw new HttpError(404, "Round not found");
  const r = q.rows[0];
  const isMines = r.game_id === "mines";
  if (!isMines && !isPokerGame(r.game_id) && !A.isArcadeGame(r.game_id)) {
    throw new HttpError(400, "Server-side verification covers mines, limbo, hilo, rps, keno, scratch, tank, roadcross, three_card_poker and pai_gow_poker. Other games return their proof in the round response.");
  }
  if (r.status === "open" || !r.round_proof) throw new HttpError(400, "The seed is revealed when the round finishes");
  const proof = r.round_proof as E.RoundProof;

  if (isPokerGame(r.game_id)) return verifyPokerRound(r);

  if (isMines) {
    const proofValid = E.verifyRoundProof(proof, "mines", A.minesProofOutcome(r.result));
    // Rounds opened before seed-derived layouts cannot be recomputed: only their proof is checked (outcomeRecomputed = null).
    const outcomeRecomputed = r.derived ? A.recomputeMines(proof.seed, roundId, r.result) : null;
    return {
      roundId, game: "mines", status: r.status,
      verified: proofValid && outcomeRecomputed !== false,
      proofValid, outcomeRecomputed, proof, outcome: r.result,
    };
  }

  const proofValid = A.verifyArcadeProof(proof, r.game_id, r.result);
  const outcomeRecomputed = A.recomputeArcade(r.game_id, proof.seed, roundId, Number(r.rtp_used), r.result);
  // Keno and Scratch: the stored multiplier must be the paytable / prize entry for the outcome, and the payout can never exceed
  // bet x multiplier (it may be lower: the published max win caps it). null = not checked for this game.
  let payoutConsistent: boolean | null = null;
  if (r.game_id === "keno") {
    const expected = A.kenoStoredMultiplier(Number(r.rtp_used), r.result);
    payoutConsistent = expected !== null && Math.abs(Number(r.multiplier) - expected) < 1e-9 &&
      Number(r.payout) <= money(Number(r.bet) * expected) + 0.005;
  } else if (r.game_id === "scratch") {
    const expected = A.scratchStoredMultiplier(r.result);
    payoutConsistent = expected !== null && Math.abs(Number(r.multiplier) - expected) < 1e-9 &&
      Number(r.payout) <= money(Number(r.bet) * expected) + 0.005;
  }
  // Tank: the stored multiplier must be the one in the signed outcome (recomputed above from the seed and rtp) and the payout can
  // never exceed bet x multiplier (the published max win may lower it; a refunded round pays the stake back).
  if (r.game_id === "tank" || r.game_id === "roadcross" || r.game_id === "towers") {
    const m = Number(r.result?.multiplier);
    payoutConsistent = Math.abs(Number(r.multiplier) - m) < 1e-9 && Number(r.payout) <= money(Number(r.bet) * m) + 0.005;
  }
  return {
    roundId,
    game: r.game_id,
    status: r.status,
    verified: proofValid && outcomeRecomputed && payoutConsistent !== false,
    proofValid,          // seedHash = sha256(seed) and the HMAC over the canonical outcome match
    outcomeRecomputed,   // every random value in the outcome is what the revealed seed produces
    payoutConsistent,    // keno and scratch: stored multiplier / payout agree with the outcome and the paytable
    proof,
    outcome: r.result,
  };
}
