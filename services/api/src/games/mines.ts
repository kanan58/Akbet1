import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool, HttpError } from "../db.js";
import * as E from "./engine.js";
import { assertCanPlay } from "../rg/rg.js";
import { deriveMines, sameLayout, MINES_FAIR_ALGORITHM } from "./minesFair.js";
import { tx, settings, checkBet, debit, balanceOf, finish, minesCashoutIn } from "./play.js";

// Server-authoritative Mines. Everything that decides money happens here, inside one PostgreSQL transaction:
// wallet row lock (debit), round row lock (pick / cashout), ledger rows with unique idempotency keys,
// and a mine layout derived from the committed seed (see minesFair.ts).
// State shape stored in game_rounds.state: { v: 2, mines, picks, m, seed, seedHash }. It is a superset of the
// older shape, so expireStaleRounds / activeRounds in play.ts keep working on these rounds.

const assertMines = (n: unknown): number => {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > E.MINES_TILES - 1)
    throw new HttpError(400, "Mines must be a whole number from 1 to 24");
  return n;
};
const assertTile = (n: unknown): number => {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n >= E.MINES_TILES)
    throw new HttpError(400, "Tile must be a whole number from 0 to 24");
  return n;
};

async function lockRound(c: PoolClient, userId: string, roundId: string) {
  const q = await c.query(
    "select * from game_rounds where id = $1 and user_id = $2 and game_id = 'mines' for update",
    [roundId, userId],
  );
  if (!q.rowCount) throw new HttpError(404, "Round not found");
  return q.rows[0];
}

// Current view of an unfinished round. Never contains mine positions or the seed.
function openView(r: any, balance: string, extra: Record<string, unknown> = {}) {
  const picks: number[] = r.state.picks;
  const m: number = r.state.m;
  const k = picks.length;
  const rtp = Number(r.rtp_used);
  return {
    roundId: r.id,
    game: "mines",
    status: "open",
    bet: Number(r.bet),
    mines: m,
    tiles: E.MINES_TILES,
    seedHash: r.state.seedHash,
    revealed: [...picks],
    picks: k,
    multiplier: k ? E.minesMultiplier(rtp, m, k) : 0,
    next: E.minesMultiplier(rtp, m, k + 1),
    balance,
    deduplicated: true,
    ...extra,
  };
}

// Stored result of a finished round (used when a request is retried after the connection dropped).
function settledView(r: any, balance: string) {
  const p = r.response_payload;
  if (p && p.status && p.status !== "open") return { ...p, balance, deduplicated: true };
  return {
    roundId: r.id,
    game: "mines",
    status: r.status,
    won: r.status === "won",
    push: r.status === "push",
    multiplier: Number(r.multiplier),
    payout: Number(r.payout),
    mines: r.result?.mines,
    outcome: r.result,
    proof: r.round_proof ?? undefined,
    balance,
    deduplicated: true,
  };
}

// ---------------- start ----------------
async function startOnce(userId: string, amount: number, mines: number, key?: string) {
  return tx(async (c) => {
    if (key) {
      const q = await c.query(
        "select * from game_rounds where user_id = $1 and idempotency_key = $2 for update",
        [userId, key],
      );
      if (q.rowCount) {
        const r = q.rows[0];
        if (r.game_id !== "mines" || Number(r.bet) !== amount || r.state?.m !== mines)
          throw new HttpError(409, "This idempotency key was already used for a different request", "IDEMPOTENCY_MISMATCH");
        const bal = await balanceOf(c, userId);
        return r.status === "open" ? openView(r, bal) : settledView(r, bal);
      }
    }

    const s = await settings(c, "mines");
    await assertCanPlay(c, userId);
    checkBet(amount, s);

    // One unfinished Mines round per player. Check first so the player gets a clear error before any money moves;
    // the partial unique index one_open_round still protects against two requests racing past this check.
    const open = await c.query(
      "select 1 from game_rounds where user_id = $1 and game_id = 'mines' and status = 'open' for update",
      [userId],
    );
    if (open.rowCount) throw new HttpError(409, "Finish your open round first", "ROUND_OPEN");

    const roundId = randomUUID();
    await debit(c, userId, amount, roundId); // locks the wallet row, writes the 'bet' ledger row (counts as turnover)

    const { seed, seedHash } = E.createRoundSeed();
    const state = { v: 2, mines: deriveMines(seed, roundId, mines), picks: [] as number[], m: mines, seed, seedHash };
    const bal = await balanceOf(c, userId);
    const payload = {
      roundId,
      game: "mines",
      status: "open",
      bet: amount,
      mines,
      tiles: E.MINES_TILES,
      next: E.minesMultiplier(s.rtp, mines, 1),
      seedHash,
      fair: "mines-v2",
      balance: bal,
    };
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,'mines',$3,'open',$4,$5,$6,$7::jsonb)`,
      [roundId, userId, amount, state, s.rtp, key ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function minesStart(userId: string, amount: number, mines: number, idempotencyKey?: string) {
  assertMines(mines);
  try {
    return await startOnce(userId, amount, mines, idempotencyKey);
  } catch (e: any) {
    // Two identical requests at the same moment: one commits, the other rolls back completely (nothing is charged twice).
    // Run it once more so the loser gets the winner's stored round instead of an error.
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_MISMATCH") {
      return startOnce(userId, amount, mines, idempotencyKey);
    }
    throw e;
  }
}

// ---------------- pick ----------------
export async function minesPick(userId: string, roundId: string, tile: number) {
  assertTile(tile);
  return tx(async (c) => {
    const r = await lockRound(c, userId, roundId);

    if (r.status !== "open") {
      // A retried pick whose answer was lost: give back the stored result instead of an error.
      const p = r.response_payload;
      const last = Array.isArray(r.result?.picks) ? r.result.picks[r.result.picks.length - 1] : undefined;
      if (p && p.status !== "open" && (p.hit === tile || last === tile)) {
        return { ...p, balance: await balanceOf(c, userId), deduplicated: true };
      }
      throw new HttpError(400, "Round already finished");
    }

    const st = r.state;
    const rtp = Number(r.rtp_used);

    // Opening the same safe tile twice changes nothing: return the current state (safe to retry on a slow network).
    if (st.picks.includes(tile)) return openView(r, await balanceOf(c, userId), { safe: true });

    if (st.mines.includes(tile)) {
      const result = { mines: st.mines, picks: st.picks, hit: tile, mineCount: st.m };
      const proof = st.seed ? E.signRoundProof(st.seed, roundId, "mines", result, rtp) : undefined;
      const payload = {
        roundId,
        game: "mines",
        status: "lost" as const,
        safe: false,
        won: false,
        push: false,
        multiplier: 0,
        payout: 0,
        hit: tile,
        mines: st.mines,
        outcome: result,
        proof,
        balance: await balanceOf(c, userId),
      };
      await finish(c, r, "lost", 0, 0, st, result, proof, payload);
      return payload;
    }

    st.picks.push(tile);
    const k = st.picks.length;
    if (k === E.MINES_TILES - st.m) return minesCashoutIn(c, userId, r, true); // every safe tile found: auto cash-out
    await c.query("update game_rounds set state = $2 where id = $1", [r.id, st]);
    return {
      roundId,
      game: "mines",
      safe: true,
      picks: k,
      revealed: [...st.picks],
      multiplier: E.minesMultiplier(rtp, st.m, k),
      next: E.minesMultiplier(rtp, st.m, k + 1),
    };
  });
}

// ---------------- cash out ----------------
export async function minesCashout(userId: string, roundId: string) {
  return tx(async (c) => {
    const r = await lockRound(c, userId, roundId);
    // Retried cash-out after a dropped connection: return the stored result, never pay twice.
    if (r.status !== "open") return settledView(r, await balanceOf(c, userId));
    if (!r.state.picks.length) throw new HttpError(400, "Open at least one tile first");
    return minesCashoutIn(c, userId, r);
  });
}

// ---------------- verify ----------------
// Only for finished rounds: the seed stays secret while the round is open.
export async function minesVerify(userId: string, roundId: string) {
  const q = await pool.query(
    "select id, status, state, result, round_proof, bet, payout, multiplier from game_rounds where id = $1 and user_id = $2 and game_id = 'mines'",
    [roundId, userId],
  );
  if (!q.rowCount) throw new HttpError(404, "Round not found");
  const r = q.rows[0];
  if (r.status === "open") throw new HttpError(409, "Round is still open. The seed is revealed when it ends.", "ROUND_OPEN");

  const proof = r.round_proof ?? null;
  const proofValid = proof ? E.verifyRoundProof(proof, "mines", r.result) : false;
  const derivable = r.state?.v === 2 && typeof r.state?.seed === "string" && Number.isInteger(r.state?.m);
  const recomputed = derivable ? deriveMines(r.state.seed, roundId, r.state.m) : null;
  return {
    roundId,
    status: r.status,
    bet: Number(r.bet),
    payout: Number(r.payout),
    multiplier: Number(r.multiplier),
    seedHash: proof?.seedHash ?? r.state?.seedHash ?? null,
    proofValid,
    layoutDerivable: derivable,
    layoutValid: derivable ? sameLayout(recomputed, r.result?.mines) : null,
    mines: r.result?.mines ?? null,
    picks: r.result?.picks ?? null,
    algorithm: derivable
      ? MINES_FAIR_ALGORITHM
      : "This round was played before seed-derived layouts; its signature is valid but the layout was not commit-bound.",
  };
}
