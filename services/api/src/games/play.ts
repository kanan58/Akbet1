import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { withTx, pool, HttpError } from "../db.js";
import * as E from "./engine.js";
import { assertCanPlay } from "../rg/rg.js";

import { money, tx, settings, checkBet, debit, credit, refundVoidedBet, balanceOf, findIdempotent, lockOpenRound, finish, lockWallet } from "./core.js";
import { hiloResume, hiloExpire, tankResume, tankExpire, towersResume, towersExpire } from "./arcadePlay.js";
import { roadResume, roadExpire } from "./roadCrossPlay.js";
import { pokerOpenView, pokerExpire } from "./pokerPlay.js";
import { isPokerGame } from "./poker.js";
import { minesLayout } from "./arcade.js";
import { cached } from "../cache.js";
import { shapeLive, shapeRecent } from "./crashLive.js";

// ---------------- instant games: dice, coinflip, wheel, plinko, multi-hot-5 ----------------
// The stored result of an earlier spin that used the same idempotency key (never charges again).
async function dedupResponse(c: PoolClient, userId: string, existing: any) {
  const bal = await balanceOf(c, userId);
  if (existing.response_payload) {
    return { ...existing.response_payload, balance: bal, deduplicated: true };
  }
  return {
    roundId: existing.id,
    game: existing.game_id,
    bet: Number(existing.bet),
    status: existing.status,
    won: existing.status === "won",
    push: existing.status === "push",
    multiplier: Number(existing.multiplier),
    payout: Number(existing.payout),
    outcome: existing.result,
    ...(existing.result ?? {}),
    proof: existing.round_proof ?? undefined,
    balance: bal,
    deduplicated: true,
  };
}

// Two identical requests at the same moment: one commits, the other hits the unique index and rolls back
// completely (nothing is charged twice). Instead of an error, the loser now gets the winner's stored result.
export async function playInstant(
  userId: string,
  game: "dice" | "coinflip" | "wheel" | "plinko" | "multi-hot-5" | "foxy-hot-20",
  amount: number,
  params: any,
  idempotencyKey?: string,
) {
  try {
    return await playInstantOnce(userId, game, amount, params, idempotencyKey);
  } catch (e: any) {
    // withTx turns a duplicate-key error into HttpError 409, so match on that (the raw pg code is gone by now).
    if (idempotencyKey && e instanceof HttpError && e.status === 409) {
      const again = await tx(async (c) => {
        const existing = await findIdempotent(c, userId, idempotencyKey);
        return existing ? dedupResponse(c, userId, existing) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

async function playInstantOnce(
  userId: string,
  game: "dice" | "coinflip" | "wheel" | "plinko" | "multi-hot-5" | "foxy-hot-20",
  amount: number,
  params: any,
  idempotencyKey?: string,
) {
  return tx(async (c) => {
    const existing = await findIdempotent(c, userId, idempotencyKey);
    if (existing) return dedupResponse(c, userId, existing);

    const s = await settings(c, game);
    await assertCanPlay(c, userId);
    checkBet(amount, s);
    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);

    const out =
      game === "dice" ? E.dice(s.rtp, params.target, params.over)
      : game === "coinflip" ? E.coinflip(s.rtp, params.pick)
      : game === "wheel" ? E.wheel(s.rtp)
      : game === "plinko" ? E.plinko(s.rtp, E.isPlinkoRows(params?.rows) && E.isPlinkoRisk(params?.risk) ? { rows: params.rows, risk: params.risk } : undefined)
      : game === "foxy-hot-20" ? E.foxyHot20(s.rtp)
      : E.multiHot5(s.rtp);

    const payout = Math.min(money(amount * out.multiplier), s.maxPayout); // published max win
    await credit(c, userId, payout, roundId);

    const status = E.roundStatus(payout, amount);
    const { seed } = E.createRoundSeed();
    const proof = E.signRoundProof(seed, roundId, game, out.detail, s.rtp);
    const bal = await balanceOf(c, userId);
    const payload = {
      roundId,
      game,
      bet: amount,
      status,
      won: status === "won",
      push: status === "push",
      multiplier: out.multiplier,
      payout,
      outcome: out.detail,
      ...out.detail,
      proof,
      balance: bal,
    };

    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, payout, multiplier, status, result, rtp_used, idempotency_key, round_proof, response_payload, settled_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb, now())`,
      [roundId, userId, game, amount, payout, out.multiplier, status, JSON.stringify(out.detail), s.rtp, idempotencyKey ?? null, JSON.stringify(proof), JSON.stringify(payload)],
    );
    return payload;
  });
}

// ---------------- crash ----------------
export async function crashStart(userId: string, amount: number, idempotencyKey?: string) {
  return tx(async (c) => {
    const existing = await findIdempotent(c, userId, idempotencyKey);
    if (existing) {
      const bal = await balanceOf(c, userId);
      if (existing.status === "open" && existing.response_payload) {
        return { ...existing.response_payload, now: Date.now(), balance: bal, deduplicated: true };
      }
      if (existing.response_payload) {
        return { ...existing.response_payload, balance: bal, deduplicated: true };
      }
    }

    const s = await settings(c, "crash");
    await assertCanPlay(c, userId);
    checkBet(amount, s);
    // settle an old round that already crashed, so the player can start again
    const old = await c.query("select * from game_rounds where user_id=$1 and game_id='crash' and status='open' for update", [userId]);
    if (old.rowCount) {
      const o = old.rows[0];
      const cur = E.crashMultAt((Date.now() - o.state.startedAt) / 1000);
      if (o.state.crashPoint <= 1 || cur > o.state.crashPoint) {
        const result = { crashPoint: o.state.crashPoint };
        const proof = o.state.seed ? E.signRoundProof(o.state.seed, o.id, "crash", result, Number(o.rtp_used)) : undefined;
        await finish(c, o, "lost", 0, 0, o.state, result, proof);
      }
    }
    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);
    const { seed, seedHash } = E.createRoundSeed();
    const state = { crashPoint: E.crashPoint(s.rtp), startedAt: Date.now(), seed, seedHash };
    const bal = await balanceOf(c, userId);
    const payload = {
      roundId,
      game: "crash",
      status: "open",
      bet: amount,
      startedAt: state.startedAt,
      now: Date.now(),
      growth: E.CRASH_GROWTH,
      seedHash,
      balance: bal,
    };
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,'crash',$3,'open',$4,$5,$6,$7::jsonb)`,
      [roundId, userId, amount, state, s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

/** Read-only live board for the Crash screen: other players' recent rounds (anonymous tags) and the latest crash points. Cached 2 s. */
export async function crashLive(userId: string) {
  const q = await cached("crash_live", 2000, async () => {
    const [rows, recent] = await Promise.all([
      pool.query(
        `select user_id, bet, status, multiplier, upper(substr(md5(user_id::text), 1, 4)) as tag
           from game_rounds
          where game_id = 'crash' and created_at > now() - interval '3 minutes'
          order by created_at desc limit 40`),
      pool.query(
        `select (result->>'crashPoint')::numeric as crash_point
           from game_rounds
          where game_id = 'crash' and status in ('won','lost') and result ? 'crashPoint' and settled_at is not null
          order by settled_at desc limit 30`),
    ]);
    return { rows: rows.rows, recent: recent.rows };
  });
  return { players: shapeLive(q.rows, userId), recent: shapeRecent(q.recent), now: Date.now() };
}

export async function crashStatus(userId: string, roundId: string) {
  return tx(async (c) => {
    const q = await c.query("select * from game_rounds where id=$1 and user_id=$2 and game_id='crash' for update", [roundId, userId]);
    if (!q.rowCount) throw new HttpError(404, "Round not found");
    const r = q.rows[0];
    if (r.status !== "open") {
      return {
        open: false,
        roundId,
        game: "crash",
        status: r.status,
        won: r.status === "won",
        push: r.status === "push",
        multiplier: Number(r.multiplier),
        payout: Number(r.payout),
        ...r.result,
        outcome: r.result,
        proof: r.round_proof ?? undefined,
      };
    }
    const cp = r.state.crashPoint;
    const cur = E.crashMultAt((Date.now() - r.state.startedAt) / 1000);
    if (cp <= 1 || cur > cp) {
      const result = { crashPoint: cp };
      const proof = r.state.seed ? E.signRoundProof(r.state.seed, roundId, "crash", result, Number(r.rtp_used)) : undefined;
      const payload = { open: false, roundId, game: "crash", status: "lost", won: false, push: false, multiplier: 0, payout: 0, crashPoint: cp, outcome: result, proof };
      await finish(c, r, "lost", 0, 0, r.state, result, proof, payload);
      return payload;
    }
    return { open: true, roundId, game: "crash", status: "open", bet: Number(r.bet), current: cur };
  });
}

export async function crashCashout(userId: string, roundId: string) {
  return tx(async (c) => {
    const r = await lockOpenRound(c, userId, roundId, "crash");
    const s = await settings(c, "crash");
    const cp = r.state.crashPoint;
    const cur = E.crashMultAt((Date.now() - r.state.startedAt) / 1000);
    if (cp <= 1 || cur > cp) {
      const result = { crashPoint: cp };
      const proof = r.state.seed ? E.signRoundProof(r.state.seed, roundId, "crash", result, Number(r.rtp_used)) : undefined;
      const payload = { roundId, game: "crash", status: "lost", won: false, push: false, multiplier: 0, payout: 0, crashPoint: cp, outcome: result, proof, balance: await balanceOf(c, userId) };
      await finish(c, r, "lost", 0, 0, r.state, result, proof, payload);
      return payload;
    }
    const bet = Number(r.bet);
    const payout = Math.min(money(bet * cur), s.maxPayout);
    await credit(c, userId, payout, roundId);
    const status = E.roundStatus(payout, bet);
    const result = { crashPoint: cp, cashedAt: cur };
    const proof = r.state.seed ? E.signRoundProof(r.state.seed, roundId, "crash", result, Number(r.rtp_used)) : undefined;
    const payload = {
      roundId,
      game: "crash",
      status,
      won: status === "won",
      push: status === "push",
      multiplier: cur,
      payout,
      crashPoint: cp,
      outcome: result,
      proof,
      balance: await balanceOf(c, userId),
    };
    await finish(c, r, status, payout, cur, r.state, result, proof, payload);
    return payload;
  });
}

// ---------------- mines ----------------
export async function minesStart(userId: string, amount: number, mines: number, idempotencyKey?: string) {
  return tx(async (c) => {
    const existing = await findIdempotent(c, userId, idempotencyKey);
    if (existing) {
      const bal = await balanceOf(c, userId);
      if (existing.response_payload) {
        return { ...existing.response_payload, balance: bal, deduplicated: true };
      }
    }

    const s = await settings(c, "mines");
    await assertCanPlay(c, userId);
    checkBet(amount, s);
    const roundId = randomUUID();
    await debit(c, userId, amount, roundId);
    const { seed, seedHash } = E.createRoundSeed();
    // derived: the layout comes from the committed seed, so GET /games/verify/:roundId can recompute it.
    const state = { mines: minesLayout(seed, roundId, mines), picks: [] as number[], m: mines, seed, seedHash, derived: true };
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
      balance: bal,
    };
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,'mines',$3,'open',$4,$5,$6,$7::jsonb)`,
      [roundId, userId, amount, state, s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

async function minesCashoutIn(c: PoolClient, userId: string, r: any, safeCleared = false) {
  const s = await settings(c, "mines");
  const k = r.state.picks.length;
  const mult = E.minesMultiplier(Number(r.rtp_used), r.state.m, k);
  const bet = Number(r.bet);
  const payout = Math.min(money(bet * mult), s.maxPayout);
  await credit(c, userId, payout, r.id);
  const status = E.roundStatus(payout, bet);
  const result = { mines: r.state.mines, picks: r.state.picks };
  const proof = r.state.seed ? E.signRoundProof(r.state.seed, r.id, "mines", result, Number(r.rtp_used)) : undefined;
  const payload = {
    ...(safeCleared ? { safe: true } : {}),
    roundId: r.id,
    game: "mines",
    status,
    won: status === "won",
    push: status === "push",
    multiplier: mult,
    payout,
    mines: r.state.mines,
    outcome: result,
    proof,
    balance: await balanceOf(c, userId),
  };
  await finish(c, r, status, payout, mult, r.state, result, proof, payload);
  return payload;
}

export async function minesPick(userId: string, roundId: string, tile: number) {
  return tx(async (c) => {
    const r = await lockOpenRound(c, userId, roundId, "mines");
    if (r.state.picks.includes(tile)) throw new HttpError(400, "Tile already opened");
    if (r.state.mines.includes(tile)) {
      const result = { mines: r.state.mines, picks: r.state.picks, hit: tile };
      const proof = r.state.seed ? E.signRoundProof(r.state.seed, roundId, "mines", result, Number(r.rtp_used)) : undefined;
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
        mines: r.state.mines,
        outcome: result,
        proof,
        balance: await balanceOf(c, userId),
      };
      await finish(c, r, "lost", 0, 0, r.state, result, proof, payload);
      return payload;
    }
    r.state.picks.push(tile);
    const k = r.state.picks.length;
    if (k === E.MINES_TILES - r.state.m) return minesCashoutIn(c, userId, r, true); // all safe tiles found
    await c.query("update game_rounds set state = $2 where id = $1", [r.id, r.state]);
    return {
      roundId,
      game: "mines",
      safe: true,
      picks: k,
      multiplier: E.minesMultiplier(Number(r.rtp_used), r.state.m, k),
      next: E.minesMultiplier(Number(r.rtp_used), r.state.m, k + 1),
    };
  });
}

export async function minesCashout(userId: string, roundId: string) {
  return tx(async (c) => {
    const r = await lockOpenRound(c, userId, roundId, "mines");
    if (!r.state.picks.length) throw new HttpError(400, "Open at least one tile first");
    return minesCashoutIn(c, userId, r);
  });
}

// ---------------- resume & recent history ----------------
export async function activeRounds(userId: string) {
  const q = await pool.query(
    "select id, game_id, bet, state, rtp_used from game_rounds where user_id = $1 and status = 'open'", [userId]);
  const out: any[] = [];
  for (const r of q.rows) {
    if (r.game_id === "crash") {
      const cur = E.crashMultAt((Date.now() - r.state.startedAt) / 1000);
      if (r.state.crashPoint <= 1 || cur > r.state.crashPoint) continue; // already crashed; settled on the next status call or start
      out.push({
        roundId: r.id,
        game: "crash",
        bet: Number(r.bet),
        startedAt: r.state.startedAt,
        now: Date.now(),
        growth: E.CRASH_GROWTH,
        seedHash: r.state.seedHash,
      });
    } else if (r.game_id === "mines") {
      const k = r.state.picks.length, rtp = Number(r.rtp_used);
      out.push({
        roundId: r.id,
        game: "mines",
        bet: Number(r.bet),
        mines: r.state.m,
        tiles: E.MINES_TILES,
        picks: r.state.picks,
        seedHash: r.state.seedHash,
        multiplier: k ? E.minesMultiplier(rtp, r.state.m, k) : 0,
        next: E.minesMultiplier(rtp, r.state.m, k + 1),
      });
    } else if (r.game_id === "hilo") {
      out.push(hiloResume(r));
    } else if (r.game_id === "tank") {
      out.push(tankResume(r));
    } else if (r.game_id === "roadcross") {
      out.push(roadResume(r));
    } else if (r.game_id === "towers") {
      out.push(towersResume(r));
    } else if (isPokerGame(r.game_id)) {
      out.push(pokerOpenView({ roundId: r.id, game: r.game_id, rtp: Number(r.rtp_used), state: r.state }));
    }
  }
  return out;
}

export async function recentHistory(userId: string, limit = 20) {
  const q = await pool.query(
    `select id, game_id, bet, payout, multiplier, status, result, rtp_used, round_proof, created_at, settled_at
     from game_rounds
     where user_id = $1 and status <> 'open'
     order by created_at desc
     limit $2`,
    [userId, Math.min(50, Math.max(1, limit))],
  );
  return q.rows.map((r) => ({
    roundId: r.id,
    game: r.game_id,
    bet: Number(r.bet),
    payout: Number(r.payout),
    multiplier: Number(r.multiplier),
    status: r.status,
    outcome: r.result,
    rtpUsed: Number(r.rtp_used),
    proof: r.round_proof,
    createdAt: r.created_at,
    settledAt: r.settled_at,
  }));
}

/**
 * Closes rounds a player walked away from. Only Mines, Crash, Hi-Lo, Tank, Road Cross and the two poker games can stay open.
 *  - Crash:  the crash point passed long ago, so the round is lost (same rule used when a new round is started).
 *  - Mines with at least one safe pick: cashed out at the multiplier reached so far.
 *  - Mines with no picks: the bet is refunded (as a 'refund', not counted as wagered), because the player never actually played.
 *  - Three Card Poker: folded (cards were seen). Pai Gow Poker: set the house way.
 *  - Hi-Lo: cashed out at the multiplier reached, or refunded the same way if no guess was ever won.
 * Safe to run often and from several servers at once: each round is locked and skipped if another worker has it.
 */
export async function expireStaleRounds(hours = 24, batch = 200) {
  const out = { closed: 0, crashLost: 0, minesCashedOut: 0, minesRefunded: 0, hiloCashedOut: 0, hiloRefunded: 0, tankCashedOut: 0, tankRefunded: 0, roadCashedOut: 0, roadRefunded: 0, towersCashedOut: 0, towersRefunded: 0, pokerSettled: 0 };
  const stale = await pool.query(
    `select id from game_rounds
     where status = 'open' and created_at < now() - ($1::numeric * interval '1 hour')
     order by created_at limit $2`,
    [hours, batch],
  );
  for (const row of stale.rows) {
    await withTx(async (c) => {
      // Lock order is wallet -> round everywhere (Hi-Lo, Limbo, RPS). Take the wallet first, then skip the round if a player action holds it.
      const owner = await c.query("select user_id from game_rounds where id = $1 and status = 'open'", [row.id]);
      if (!owner.rowCount) return;
      await lockWallet(c, owner.rows[0].user_id);
      const q = await c.query("select * from game_rounds where id = $1 and status = 'open' for update skip locked", [row.id]);
      if (!q.rowCount) return;
      const r = q.rows[0];
      if (r.game_id === "crash") {
        const result = { crashPoint: r.state.crashPoint, expired: true };
        const proof = r.state.seed ? E.signRoundProof(r.state.seed, r.id, "crash", result, Number(r.rtp_used)) : undefined;
        await finish(c, r, "lost", 0, 0, r.state, result, proof);
        out.crashLost++;
      } else if (r.game_id === "mines") {
        if (r.state.picks.length > 0) {
          await minesCashoutIn(c, r.user_id, r);
          out.minesCashedOut++;
        } else {
          const bet = Number(r.bet);
          await refundVoidedBet(c, r.user_id, bet, r.id);
          const result = { mines: r.state.mines, picks: [], expired: true };
          const proof = r.state.seed ? E.signRoundProof(r.state.seed, r.id, "mines", result, Number(r.rtp_used)) : undefined;
          await finish(c, r, "push", bet, 1, r.state, result, proof);
          out.minesRefunded++;
        }
      } else if (r.game_id === "hilo") {
        if ((await hiloExpire(c, r)) === "cashedOut") out.hiloCashedOut++;
        else out.hiloRefunded++;
      } else if (r.game_id === "tank") {
        if ((await tankExpire(c, r)) === "cashedOut") out.tankCashedOut++;
        else out.tankRefunded++;
      } else if (r.game_id === "roadcross") {
        if ((await roadExpire(c, r)) === "cashedOut") out.roadCashedOut++;
        else out.roadRefunded++;
      } else if (r.game_id === "towers") {
        if ((await towersExpire(c, r)) === "cashedOut") out.towersCashedOut++;
        else out.towersRefunded++;
      } else if (isPokerGame(r.game_id)) {
        await pokerExpire(c, r);
        out.pokerSettled++;
      } else {
        return;
      }
      out.closed++;
    });
  }
  return out;
}
