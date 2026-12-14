// Pure game math for House-Banked Poker: Three Card Poker and Pai Gow Poker. No database access here.
//
// Fairness: the whole deck order is derived from the round seed (createRng(seed, roundId, 0), see fair.ts), so it is fixed
// before the player makes any decision and can be re-derived once the seed is revealed. The RTP setting NEVER touches the
// shuffle. It only scales what a win pays (the "profit factor" k): a winning stake returns stake * (1 + k).
//
// Three Card Poker: Ante, then Play (= ante) or Fold. Dealer qualifies with Queen high. Ante bonus 5 / 4 / 1 for
//   straight flush / three of a kind / straight. Standard table = k 1 (even money). RTP = returned / wagered (Ante + Play)
//   under optimal play, computed exactly over every deal.
// Pai Gow Poker: 53 cards (joker = ace, or completes a straight / flush). The house banks and wins exact ties ("copies").
//   Standard table = k 0.95 (5% commission). RTP assumes the player sets the hand the house way, like the dealer.
import { createRng } from "./fair.js";
import { floor2, verifyRoundProof, type RoundProof } from "./engine.js";
import { canonical } from "./arcade.js";

export const POKER_GAMES = ["three_card_poker", "pai_gow_poker"] as const;
export type PokerGame = (typeof POKER_GAMES)[number];
export const isPokerGame = (g: string): g is PokerGame => (POKER_GAMES as readonly string[]).includes(g);

// ---------------- cards ----------------
// Card index 0..51: rank = i % 13 + 2 (14 = ace), suit = floor(i / 13). 52 = joker (Pai Gow only).
export const JOKER = 52;
export interface PokerCard { rank: number; suit: number; joker?: boolean }
export const rankOf = (i: number): number => (i === JOKER ? 14 : (i % 13) + 2);
export const suitOf = (i: number): number => (i === JOKER ? -1 : Math.floor(i / 13));
export const cardView = (i: number): PokerCard =>
  i === JOKER ? { rank: 14, suit: -1, joker: true } : { rank: rankOf(i), suit: suitOf(i) };
export const cardIndex = (c: PokerCard): number => (c.joker ? JOKER : c.suit * 13 + c.rank - 2);

export const deckSize = (game: PokerGame): number => (game === "pai_gow_poker" ? 53 : 52);
export const handSize = (game: PokerGame): number => (game === "pai_gow_poker" ? 7 : 3);

export function shuffledDeck(game: PokerGame, seed: string, roundId: string): number[] {
  return createRng(seed, roundId, 0).shuffle(Array.from({ length: deckSize(game) }, (_, i) => i));
}

export function deal(game: PokerGame, seed: string, roundId: string): { player: number[]; dealer: number[] } {
  const d = shuffledDeck(game, seed, roundId);
  const n = handSize(game);
  return { player: d.slice(0, n), dealer: d.slice(n, 2 * n) };
}

// ---------------- Three Card Poker hands ----------------
export const TC_HANDS = ["high_card", "pair", "flush", "straight", "three_of_a_kind", "straight_flush"] as const;
const TC_BASE = 16 ** 3;

/** Higher number = better hand. A-2-3 is the lowest straight, Q-K-A the highest. */
export function value3(a: number, b: number, c: number): number {
  let x = rankOf(a), y = rankOf(b), z = rankOf(c), t: number;
  if (x < y) { t = x; x = y; y = t; }
  if (y < z) { t = y; y = z; z = t; }
  if (x < y) { t = x; x = y; y = t; }
  const flush = suitOf(a) === suitOf(b) && suitOf(b) === suitOf(c);
  const wheel = x === 14 && y === 3 && z === 2;
  const straight = wheel || (x - y === 1 && y - z === 1);
  const high = wheel ? 3 : x;
  if (straight && flush) return 5 * TC_BASE + high * 256;
  if (x === z) return 4 * TC_BASE + x * 256;
  if (straight) return 3 * TC_BASE + high * 256;
  if (flush) return 2 * TC_BASE + x * 256 + y * 16 + z;
  if (x === y) return TC_BASE + x * 256 + z * 16;
  if (y === z) return TC_BASE + y * 256 + x * 16;
  return x * 256 + y * 16 + z;
}
export const hand3 = (cards: number[]) => value3(cards[0]!, cards[1]!, cards[2]!);
export const tcName = (v: number) => TC_HANDS[Math.floor(v / TC_BASE)]!;
export const dealerQualifies = (v: number): boolean => v >= 12 * 256; // Queen high or better
/** Ante bonus in units of the ante, paid when the player plays, whatever the dealer holds. */
export const anteBonus = (v: number): number => {
  const cat = Math.floor(v / TC_BASE);
  return cat === 5 ? 5 : cat === 4 ? 4 : cat === 3 ? 1 : 0;
};

export type TcResult = "fold" | "dealer_not_qualified" | "win" | "tie" | "lose";
/** Returned amount (stakes included) in units of the ante. */
export function tcSettle(player: number[], dealer: number[], decision: "play" | "fold", k: number) {
  const pv = hand3(player), dv = hand3(dealer);
  const qualifies = dealerQualifies(dv);
  const bonus = decision === "play" ? anteBonus(pv) : 0;
  let result: TcResult;
  let units = 0;
  if (decision === "fold") result = "fold";
  else if (!qualifies) { result = "dealer_not_qualified"; units = 1 + k + 1; } // ante wins, play pushes
  else if (pv > dv) { result = "win"; units = 2 * (1 + k); }
  else if (pv === dv) { result = "tie"; units = 2; }
  else result = "lose";
  return { result, units: units + bonus * k, anteBonus: bonus, playerValue: pv, dealerValue: dv, dealerQualifies: qualifies };
}

// ---------------- Pai Gow hands ----------------
export const PG_HANDS = ["high_card", "pair", "two_pair", "three_of_a_kind", "straight", "flush", "full_house",
  "four_of_a_kind", "straight_flush", "royal_flush", "five_aces"] as const;
const PG_BASE = 32 ** 5;
export const pgName = (v: number) => PG_HANDS[Math.floor(v / PG_BASE)]!;
const pack = (cat: number, k: number[]) => {
  let v = cat;
  for (let i = 0; i < 5; i++) v = v * 32 + (k[i] ?? 0);
  return v;
};

// ranks / suits of exactly five cards. A-2-3-4-5 ranks as the second-highest straight (common casino rule).
function rank5(ranks: number[], flush: boolean): number {
  const r = [...ranks].sort((a, b) => b - a);
  const groups: [number, number][] = []; // [count, rank]
  for (let i = 0; i < 5; ) {
    let j = i + 1;
    while (j < 5 && r[j] === r[i]) j++;
    groups.push([j - i, r[i]!]);
    i = j;
  }
  groups.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const top = groups[0]![0];
  const wheel = groups.length === 5 && r[0] === 14 && r[1] === 5 && r[4] === 2;
  const straight = groups.length === 5 && (wheel || r[0]! - r[4]! === 4);
  const key = wheel ? 27 : 2 * r[0]!; // between K-high (26) and A-high (28)
  const kickers = groups.map((g) => g[1]);
  if (top === 5) return pack(10, kickers);
  if (straight && flush) return !wheel && r[0] === 14 ? pack(9, [key]) : pack(8, [key]);
  if (top === 4) return pack(7, kickers);
  if (top === 3 && groups[1]![0] === 2) return pack(6, kickers);
  if (flush) return pack(5, r);
  if (straight) return pack(4, [key]);
  if (top === 3) return pack(3, kickers);
  if (top === 2 && groups[1]![0] === 2) return pack(2, kickers);
  return pack(top === 2 ? 1 : 0, kickers);
}

/** Five-card hand. The joker counts as an ace unless it can complete a straight, flush or straight flush. */
export function value5(cards: number[]): number {
  const ranks = cards.map(rankOf);
  const hasJoker = cards.includes(JOKER);
  const s0 = suitOf(cards[0]!);
  let best = rank5(ranks, !hasJoker && cards.every((c) => suitOf(c) === s0));
  if (!hasJoker) return best;
  const rest = cards.filter((c) => c !== JOKER);
  const suit = suitOf(rest[0]!);
  const suited = rest.every((c) => suitOf(c) === suit);
  const restRanks = rest.map(rankOf);
  for (let r = 2; r <= 14; r++) {
    // A flush needs a card of that suit that is not already held; an off-suit stand-in can only complete a straight.
    const flush = suited && !restRanks.includes(r);
    const v = rank5([...restRanks, r], flush);
    const cat = Math.floor(v / PG_BASE);
    if ((cat === 4 || cat === 5 || cat === 8 || cat === 9) && v > best) best = v;
  }
  return best;
}

/** Two-card hand: a pair or a high card. The joker is an ace. */
export function value2(cards: number[]): number {
  const a = rankOf(cards[0]!), b = rankOf(cards[1]!);
  return a === b ? pack(1, [a]) : pack(0, [Math.max(a, b), Math.min(a, b)]);
}

export interface Split { high: number[]; low: number[] }
/** Positions (0..6) of the two low cards -> the split. */
export function splitByLow(cards: number[], low: readonly number[]): Split {
  if (cards.length !== 7 || low.length !== 2 || low[0] === low[1] || !low.every((i) => Number.isInteger(i) && i >= 0 && i < 7)) {
    throw new RangeError("low must be two different positions from 0 to 6");
  }
  return { high: cards.filter((_, i) => !low.includes(i)), low: [cards[low[0]!]!, cards[low[1]!]!] };
}
/** A split is legal only when the five-card hand ranks above the two-card hand (otherwise it is a foul). */
export const isLegalSplit = (s: Split): boolean => value5(s.high) > value2(s.low);

const LOW_POSITIONS: [number, number][] = [];
for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) LOW_POSITIONS.push([i, j]);

// Cheap test: can any five of the seven cards be a straight or a flush (joker included)?
function mayHoldStraightOrFlush(cards: number[]): boolean {
  const joker = cards.includes(JOKER) ? 1 : 0;
  const suits = [0, 0, 0, 0];
  let mask = 0;
  for (const c of cards) {
    if (c === JOKER) continue;
    suits[suitOf(c)]!++;
    mask |= 1 << rankOf(c);
  }
  if (Math.max(...suits) + joker >= 5) return true;
  if (mask & (1 << 14)) mask |= 1 << 1; // ace also plays low
  for (let lo = 1; lo <= 10; lo++) {
    let n = joker;
    for (let r = lo; r < lo + 5; r++) n += (mask >> r) & 1;
    if (n >= 5) return true;
  }
  return false;
}

/**
 * The fixed rule the dealer always uses (and the player can ask for):
 *  - Five aces: two aces in front, unless the other two cards are kings (then the kings go in front).
 *  - Four of a kind: with another pair, that pair goes in front. Otherwise keep 2s-6s together, keep 7s-10s together
 *    only if an ace or king can go in front, and split jacks or higher.
 *  - Two trips: a pair from the higher trips goes in front. Full house: the highest pair goes in front.
 *  - Three pairs: the highest pair goes in front.
 *  - No pair, one pair or plain trips: keep a straight or flush behind (with the best possible front) if there is one.
 *  - Trips: two best side cards in front; trip aces put one ace and the best side card in front.
 *  - Two pairs: keep both behind if the pairs are 9 or lower and an ace can go in front, otherwise split them.
 *  - One pair: the two best side cards go in front. No pair: the 2nd and 3rd best cards go in front.
 */
export function houseWay(cards: number[]): Split {
  const order = cards.map((_, i) => i).sort((a, b) => rankOf(cards[b]!) - rankOf(cards[a]!) || a - b);
  const at = new Map<number, number[]>(); // rank -> positions
  for (const i of order) {
    const r = rankOf(cards[i]!);
    const list = at.get(r);
    if (list) list.push(i);
    else at.set(r, [i]);
  }
  const ranksWith = (test: (n: number) => boolean) => [...at].filter(([, p]) => test(p.length)).map(([r]) => r).sort((a, b) => b - a);
  const fives = ranksWith((n) => n === 5), quads = ranksWith((n) => n === 4), trips = ranksWith((n) => n === 3);
  const pairs = ranksWith((n) => n === 2), singles = ranksWith((n) => n === 1).map((r) => at.get(r)![0]!);
  const pairOf = (r: number) => at.get(r)!.slice(0, 2);
  const done = (low: number[]) => splitByLow(cards, low);

  if (fives.length) return done(pairs[0] === 13 ? pairOf(13) : pairOf(14));
  if (quads.length) {
    const other = trips[0] ?? pairs[0];
    if (other !== undefined) return done(pairOf(other));
    const q = quads[0]!;
    const keep = q <= 6 || (q <= 10 && rankOf(cards[singles[0]!]!) >= 13);
    return done(keep ? [singles[0]!, singles[1]!] : pairOf(q));
  }
  if (trips.length === 2) return done(pairOf(trips[0]!));
  if (trips.length === 1 && pairs.length) return done(pairOf(pairs[0]!));
  if (pairs.length === 3) return done(pairOf(pairs[0]!));

  if (pairs.length + trips.length <= 1 && mayHoldStraightOrFlush(cards)) {
    let best: { split: Split; low: number; high: number } | null = null;
    for (const pos of LOW_POSITIONS) {
      const split = done(pos);
      const high = value5(split.high), low = value2(split.low);
      const cat = Math.floor(high / PG_BASE);
      if (cat !== 4 && cat !== 5 && cat !== 8 && cat !== 9) continue;
      if (high > low && (!best || low > best.low || (low === best.low && high > best.high))) best = { split, low, high };
    }
    if (best) return best.split;
  }

  if (trips.length) {
    return done(trips[0] === 14 ? [at.get(14)![0]!, singles[0]!] : [singles[0]!, singles[1]!]);
  }
  if (pairs.length === 2) {
    const keep = pairs[0]! <= 9 && rankOf(cards[singles[0]!]!) === 14;
    return done(keep ? [singles[0]!, singles[1]!] : pairOf(pairs[1]!));
  }
  if (pairs.length === 1) return done([singles[0]!, singles[1]!]);
  return done([singles[1]!, singles[2]!]);
}

export type HandResult = "win" | "lose";
export type PgResult = "fold" | "win" | "push" | "lose";
/** Returned amount (stake included) in units of the bet. player = null means the player folded. */
export function pgSettle(player: Split | null, dealer: Split, k: number) {
  if (!player) return { result: "fold" as PgResult, units: 0, highResult: null, lowResult: null };
  const highResult: HandResult = value5(player.high) > value5(dealer.high) ? "win" : "lose"; // dealer wins copies
  const lowResult: HandResult = value2(player.low) > value2(dealer.low) ? "win" : "lose";
  const result: PgResult = highResult !== lowResult ? "push" : highResult;
  return { result, units: result === "win" ? 1 + k : result === "push" ? 1 : 0, highResult, lowResult };
}

// ---------------- RTP ----------------
// Pai Gow, house way against house way: P(win both) and P(lose both). Measured over 20,000,000 seeded deals
// (standard error about 0.01 percentage points); the test suite re-checks them.
export const PG_P_WIN = 0.290062;
export const PG_P_LOSE = 0.302259;

interface TcRow { count: number; bonus: number; notQualified: number; win: number; lose: number }
const TC_PLAYER_HANDS = 22100; // C(52,3)
const TC_DEALER_HANDS = 18424; // C(49,3)
let tcRows: TcRow[] | null = null;

// Exact table over every player hand x dealer hand, grouped by suit symmetry. Built once, on first use (well under a second).
function tcTable(): TcRow[] {
  if (tcRows) return tcRows;
  const values = new Int32Array(52 * 52 * 52);
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++) values[a * 2704 + b * 52 + c] = value3(a, b, c);
  const perms: number[][] = [];
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) for (let c = 0; c < 4; c++) for (let d = 0; d < 4; d++)
    if (new Set([a, b, c, d]).size === 4) perms.push([a, b, c, d]);
  const classes = new Map<number, { hand: [number, number, number]; count: number }>();
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++) {
    let key = Infinity;
    for (const p of perms) {
      const m = [a, b, c].map((i) => p[suitOf(i)]! * 13 + (i % 13)).sort((x, y) => x - y);
      key = Math.min(key, m[0]! * 2704 + m[1]! * 52 + m[2]!);
    }
    const e = classes.get(key);
    if (e) e.count++;
    else classes.set(key, { hand: [a, b, c], count: 1 });
  }
  tcRows = [...classes.values()].map(({ hand, count }) => {
    const pv = values[hand[0] * 2704 + hand[1] * 52 + hand[2]]!;
    let notQualified = 0, win = 0, lose = 0;
    const rest: number[] = [];
    for (let i = 0; i < 52; i++) if (!hand.includes(i)) rest.push(i);
    for (let i = 0; i < 49; i++) for (let j = i + 1; j < 49; j++) {
      const base = rest[i]! * 2704 + rest[j]! * 52;
      for (let l = j + 1; l < 49; l++) {
        const dv = values[base + rest[l]!]!;
        if (!dealerQualifies(dv)) notQualified++;
        else if (pv > dv) win++;
        else if (pv < dv) lose++;
      }
    }
    return { count, bonus: anteBonus(pv), notQualified, win, lose };
  });
  return tcRows;
}

/** Exact Three Card Poker figures for profit factor k when the player folds or plays each hand optimally. */
export function tcOptimal(k: number) {
  let ev = 0, played = 0;
  for (const r of tcTable()) {
    const play = r.bonus * k + (r.notQualified * k + r.win * 2 * k - r.lose * 2) / TC_DEALER_HANDS;
    if (play >= -1) { ev += r.count * play; played += r.count; }
    else ev -= r.count;
  }
  const evPerAnte = ev / TC_PLAYER_HANDS, playRate = played / TC_PLAYER_HANDS;
  return { evPerAnte, playRate, rtp: 1 + evPerAnte / (1 + playRate) }; // rtp = returned / total wagered
}

export const STANDARD_K: Record<PokerGame, number> = { three_card_poker: 1, pai_gow_poker: 0.95 };
export const rtpForFactor = (game: PokerGame, k: number): number =>
  100 * (game === "three_card_poker" ? tcOptimal(k).rtp : 1 + PG_P_WIN * k - PG_P_LOSE);

const factorCache = new Map<string, number>();
/**
 * The super admin's RTP (50 - 100, two decimals) -> profit factor k. The RTP of the standard table (rounded to two
 * decimals) gives exactly the standard payouts.
 */
export function profitFactor(game: PokerGame, rtp: number): number {
  if (!(rtp >= 50 && rtp <= 100)) throw new RangeError("rtp must be between 50 and 100");
  const key = `${game}:${rtp}`;
  const hit = factorCache.get(key);
  if (hit !== undefined) return hit;
  const std = STANDARD_K[game];
  let k: number;
  if (rtp.toFixed(2) === rtpForFactor(game, std).toFixed(2)) k = std;
  else if (game === "pai_gow_poker") k = (rtp / 100 - 1 + PG_P_LOSE) / PG_P_WIN;
  else {
    let lo = 0, hi = 2;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (rtpForFactor(game, mid) > rtp) hi = mid;
      else lo = mid;
    }
    k = lo;
  }
  k = Math.max(0, Math.round(k * 1e6) / 1e6); // never below 0: a winning hand always returns at least its stake
  factorCache.set(key, k);
  return k;
}

/**
 * Lowest RTP the paytable can reach: profit factor 0, where a win only returns the stake. Below it the factor would have to go
 * negative (a "win" paying less than the stake), so profitFactor stops at 0 and PUT /admin/games/:id refuses a lower RTP.
 */
export const minRtp = (game: PokerGame): number => Math.ceil(rtpForFactor(game, 0) * 100) / 100;

// ---------------- the finished hand ----------------
export type PokerDecision = "play" | "set" | "house_way" | "fold";
export const payoutOf = (ante: number, units: number): number => floor2(ante * units);

/** Builds the stored outcome of a finished hand. `low` (positions) is only used for a manual Pai Gow "set". */
export function resolveHand(
  game: PokerGame, seed: string, roundId: string, k: number, ante: number, decision: PokerDecision, low?: readonly number[],
) {
  const cards = deal(game, seed, roundId);
  const base = { decision, ante, k, player: cards.player.map(cardView), dealer: cards.dealer.map(cardView) };
  if (game === "three_card_poker") {
    if (decision !== "play" && decision !== "fold") throw new RangeError("Three Card Poker is play or fold");
    const s = tcSettle(cards.player, cards.dealer, decision, k);
    return {
      units: s.units,
      staked: decision === "play" ? 2 * ante : ante,
      outcome: {
        ...base, result: s.result as string, playerHand: tcName(s.playerValue), dealerHand: tcName(s.dealerValue),
        dealerQualifies: s.dealerQualifies, anteBonus: s.anteBonus,
      },
    };
  }
  if (decision === "play") throw new RangeError("Pai Gow Poker hands are set, house way or fold");
  const player = decision === "fold" ? null : decision === "set" ? splitByLow(cards.player, low ?? []) : houseWay(cards.player);
  if (player && !isLegalSplit(player)) throw new RangeError("The five-card hand must rank higher than the two-card hand");
  const dealer = houseWay(cards.dealer);
  const s = pgSettle(player, dealer, k);
  const view = (x: Split) => ({
    high: x.high.map(cardView), low: x.low.map(cardView), highHand: pgName(value5(x.high)), lowHand: pgName(value2(x.low)),
  });
  return {
    units: s.units,
    staked: ante,
    outcome: {
      ...base, result: s.result as string, highResult: s.highResult, lowResult: s.lowResult,
      playerSplit: player ? view(player) : null, dealerSplit: view(dealer),
      // positions of the two low cards among the player's seven, so the split can be re-derived
      low: player ? player.low.map((c) => cards.player.indexOf(c)) : null,
    },
  };
}

// ---------------- verification of a finished hand (GET /games/verify/:roundId) ----------------
// Re-derives the deck from the revealed seed, replays the decision and checks the cards, hands, result and payout.
export function verifyPokerRound(r: {
  id: string; game_id: PokerGame; status: string; result: any; round_proof: RoundProof; bet: string; payout: string;
}) {
  const proof = r.round_proof;
  const proofValid = verifyRoundProof(proof, r.game_id, canonical(r.result));
  let outcomeRecomputed = false;
  let payoutConsistent = false;
  try {
    const o = r.result;
    const hand = resolveHand(r.game_id, proof.seed, r.id, o.k, o.ante, o.decision, o.low ?? undefined);
    outcomeRecomputed = JSON.stringify(canonical(hand.outcome)) === JSON.stringify(canonical(o));
    const expected = payoutOf(o.ante, hand.units);
    // The payout may be lower than the table amount only when the published max win capped it.
    payoutConsistent = Number(r.bet) === floor2(hand.staked) && Number(r.payout) <= expected + 0.005;
  } catch {
    // an outcome that cannot be replayed is not verified
  }
  return {
    roundId: r.id,
    game: r.game_id,
    status: r.status,
    verified: proofValid && outcomeRecomputed && payoutConsistent,
    proofValid,
    outcomeRecomputed,
    payoutConsistent,
    deck: shuffledDeck(r.game_id, proof.seed, r.id).map(cardView), // player's cards first, then the dealer's
    proof,
    outcome: r.result,
  };
}
