// Client copy of the pure poker rules in services/api/src/games/poker.ts (card values, hand names, Pai Gow split rule, house way).
// It only powers what the screen shows BEFORE the server settles a hand: the hand name, the "high must outrank low" check and the
// House Way helper. It is a copy taken straight from the server file; the server stays the only authority and re-checks every
// split, deals every card and decides every payout. Cards: 0..51 = suit * 13 + rank - 2 (rank 14 = ace; suit 0 spades, 1 hearts,
// 2 diamonds, 3 clubs), 52 = the Pai Gow joker.
export const JOKER = 52;
export interface PokerCard { rank: number; suit: number; joker?: boolean }
export const rankOf = (i: number): number => (i === JOKER ? 14 : (i % 13) + 2);
export const suitOf = (i: number): number => (i === JOKER ? -1 : Math.floor(i / 13));
export const cardView = (i: number): PokerCard =>
  i === JOKER ? { rank: 14, suit: -1, joker: true } : { rank: rankOf(i), suit: suitOf(i) };
export const cardIndex = (c: PokerCard): number => (c.joker ? JOKER : c.suit * 13 + c.rank - 2);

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
