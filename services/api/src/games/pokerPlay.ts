// Server-authoritative play for House-Banked Poker (Three Card Poker, Pai Gow Poker).
//
// Same money rules as every other game: ONE PostgreSQL transaction per action, lock order wallet row -> game round.
//   deal  : debit the ante (ledger 'bet' = turnover), store an open round with a secret seed.
//   play  : Three Card Poker only, debit the Play bet (second ledger 'bet' row, key 'play:<roundId>'), settle.
//   set / house-way : Pai Gow only, settle. fold : settle with no further charge.
// Ledger keys 'bet:' / 'play:' / 'win:' + roundId are unique, so nothing can be charged or paid twice. The deal's
// idempotencyKey is unique per player; an action's key is kept in the round state, so a retry returns the stored result.
// While a round is open the client gets only its own cards and seedHash. Seed and dealer cards appear after settlement.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { HttpError } from "../db.js";
import { assertCanPlay } from "../rg/rg.js";
import { canonical } from "./arcade.js";
import { createRoundSeed, floor2, roundStatus, signRoundProof } from "./engine.js";
import { money, tx, settings, checkBet, debit, credit, balanceOf, findIdempotent, finish, lockWallet, lockRound } from "./core.js";
import * as P from "./poker.js";

export interface PokerState {
  seed: string;
  seedHash: string;
  ante: number;
  k: number; // profit factor fixed at the deal, so a settings change never affects a hand in progress
  last?: { key: string; request: string; payload: Record<string, unknown> };
}

const keyConflict = () =>
  new HttpError(409, "This request key was already used for a different bet", "IDEMPOTENCY_CONFLICT");

/** What the player may see while the round is open: never the seed, never the dealer's cards. */
export function pokerOpenView(p: { roundId: string; game: P.PokerGame; rtp: number; state: PokerState; balance?: string | number }) {
  const cards = P.deal(p.game, p.state.seed, p.roundId).player;
  return {
    roundId: p.roundId,
    game: p.game,
    status: "open" as const,
    bet: p.state.ante,
    seedHash: p.state.seedHash,
    cards: cards.map(P.cardView),
    ...(p.game === "pai_gow_poker" ? { actions: ["set", "house-way", "fold"] } : { actions: ["play", "fold"], playBet: p.state.ante }),
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
}

async function dedupDeal(c: PoolClient, userId: string, ex: any, game: P.PokerGame, ante: number) {
  if (ex.game_id !== game || Number(ex.state?.ante) !== ante) throw keyConflict();
  const balance = await balanceOf(c, userId);
  if (ex.status !== "open") return { ...ex.response_payload, balance, deduplicated: true };
  const q = await c.query("select rtp_used from game_rounds where id = $1", [ex.id]);
  return { ...pokerOpenView({ roundId: ex.id, game, rtp: Number(q.rows[0].rtp_used), state: ex.state, balance }), deduplicated: true };
}

async function dealOnce(userId: string, game: P.PokerGame, ante: number, idempotencyKey?: string) {
  return tx(async (c) => {
    await lockWallet(c, userId); // a concurrent duplicate waits here, then finds the first request's committed round
    const ex = await findIdempotent(c, userId, idempotencyKey);
    if (ex) return dedupDeal(c, userId, ex, game, ante);

    const s = await settings(c, game);
    await assertCanPlay(c, userId);
    checkBet(ante, s);
    // Three Card Poker needs a second, equal bet to play the hand: do not deal to someone who could only fold.
    if (game === "three_card_poker" && Number(await balanceOf(c, userId)) < 2 * ante) {
      throw new HttpError(402, "Not enough coins for the ante and the Play bet");
    }

    const roundId = randomUUID();
    await debit(c, userId, ante, roundId);
    const state: PokerState = { ...createRoundSeed(), ante, k: P.profitFactor(game, s.rtp) };
    const payload = pokerOpenView({ roundId, game, rtp: s.rtp, state, balance: await balanceOf(c, userId) });
    // one_open_round (user_id, game_id) makes a second open hand of the same game impossible.
    await c.query(
      `insert into game_rounds(id, user_id, game_id, bet, status, state, rtp_used, idempotency_key, response_payload)
       values ($1,$2,$3,$4,'open',$5::jsonb,$6,$7,$8::jsonb)`,
      [roundId, userId, game, ante, JSON.stringify(state), s.rtp, idempotencyKey ?? null, JSON.stringify(payload)],
    );
    return payload;
  });
}

export async function pokerDeal(userId: string, game: P.PokerGame, ante: number, idempotencyKey?: string) {
  try {
    return await dealOnce(userId, game, ante, idempotencyKey);
  } catch (e: any) {
    if (idempotencyKey && e instanceof HttpError && e.status === 409 && e.code !== "IDEMPOTENCY_CONFLICT") {
      const again = await tx(async (c) => {
        await lockWallet(c, userId);
        const ex = await findIdempotent(c, userId, idempotencyKey);
        return ex ? dedupDeal(c, userId, ex, game, ante) : null;
      });
      if (again) return again;
    }
    throw e;
  }
}

// Finishes the hand. The caller holds the wallet and round locks and has already taken any Play bet.
async function settle(
  c: PoolClient, r: any, decision: P.PokerDecision, low?: number[], action?: { key: string; request: string },
) {
  const game = r.game_id as P.PokerGame;
  const st: PokerState = r.state;
  const userId = r.user_id as string;
  const rtp = Number(r.rtp_used);
  const s = await settings(c, game);

  const hand = P.resolveHand(game, st.seed, r.id, st.k, st.ante, decision, low);
  const payout = Math.min(P.payoutOf(st.ante, hand.units), s.maxPayout); // published max win
  await credit(c, userId, payout, r.id);

  const staked = money(hand.staked);
  const status = roundStatus(payout, staked);
  const multiplier = floor2(payout / staked);
  const outcome = canonical(hand.outcome);
  const proof = signRoundProof(st.seed, r.id, game, outcome, rtp);
  const payload = {
    roundId: r.id,
    game,
    bet: staked, // ante + Play bet
    status,
    won: status === "won",
    push: status === "push",
    multiplier,
    payout,
    ...outcome,
    outcome,
    proof,
    balance: await balanceOf(c, userId),
  };
  if (action) st.last = { ...action, payload };
  await c.query("update game_rounds set bet = $2 where id = $1", [r.id, staked]);
  await finish(c, r, status, payout, multiplier, st, outcome, proof, payload);
  return payload;
}

// One player decision on an open hand. `request` identifies the decision, so a key cannot be reused for another one.
async function act(
  userId: string, game: P.PokerGame, roundId: string, decision: P.PokerDecision, idempotencyKey?: string, low?: number[],
) {
  const request = low ? `${decision}:${low.join(",")}` : decision;
  return tx(async (c) => {
    await lockWallet(c, userId);
    const r = await lockRound(c, userId, roundId, game);
    const st: PokerState = r.state;
    if (idempotencyKey && st.last?.key === idempotencyKey) {
      if (st.last.request !== request) throw keyConflict();
      return { ...st.last.payload, balance: await balanceOf(c, userId), deduplicated: true };
    }
    if (r.status !== "open") throw new HttpError(400, "Round already finished");

    if (decision === "set") {
      const split = P.splitByLow(P.deal(game, st.seed, r.id).player, low!);
      if (!P.isLegalSplit(split)) throw new HttpError(400, "The five-card hand must rank higher than the two-card hand", "FOUL_HAND");
    }
    if (decision === "play") {
      await assertCanPlay(c, userId); // new money: a player who locked or excluded themselves may only fold
      await debit(c, userId, st.ante, r.id, "play:" + r.id);
    }
    return settle(c, r, decision, low, idempotencyKey ? { key: idempotencyKey, request } : undefined);
  });
}

export const threeCardPlay = (userId: string, roundId: string, key?: string) => act(userId, "three_card_poker", roundId, "play", key);
export const paiGowSet = (userId: string, roundId: string, low: number[], key?: string) =>
  act(userId, "pai_gow_poker", roundId, "set", key, [...low].sort((a, b) => a - b));
export const paiGowHouseWay = (userId: string, roundId: string, key?: string) => act(userId, "pai_gow_poker", roundId, "house_way", key);
export const pokerFold = (userId: string, game: P.PokerGame, roundId: string, key?: string) => act(userId, game, roundId, "fold", key);

// Abandoned hand (caller holds the wallet and round locks). Three Card Poker folds: the player has seen the cards, so the
// ante is not refunded. Pai Gow is set the house way, which needs no further bet and is never worse than folding.
export async function pokerExpire(c: PoolClient, r: any): Promise<void> {
  await settle(c, r, r.game_id === "pai_gow_poker" ? "house_way" : "fold");
}

/** Super admin RTP -> the payouts the player actually gets. Read-only. */
export function pokerOdds(game: P.PokerGame, rtp: number) {
  const k = P.profitFactor(game, rtp);
  const returns = (profit: number) => floor2(1 + profit * k);
  return game === "three_card_poker"
    ? { winMultiplier: returns(1), anteBonus: { straight_flush: floor2(5 * k), three_of_a_kind: floor2(4 * k), straight: floor2(k) }, dealerQualifies: "queen_high" }
    : { winMultiplier: floor2(1 + k), pushMultiplier: 1, dealerWinsCopies: true };
}
