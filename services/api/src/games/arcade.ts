// Pure game math + fairness for the arcade games: Limbo, Hi-Lo, Rock Paper Scissors, Keno and Scratch. No database access here.
//
// Fairness model (same trust model as the older games, but now independently re-computable):
//   * The server creates a random round seed. Its SHA-256 (seedHash) is the commitment; it is shown to the player
//     as soon as a round is open (Hi-Lo) and together with the result for instant rounds (Limbo, RPS, Keno, Scratch).
//   * Every random value is DERIVED from that seed: createRng(seed, roundId, nonce) = HMAC-SHA256 stream
//     (see fair.ts). Limbo, RPS and Keno use nonce 0. Scratch uses nonce 0 (prize tier) and nonce 1 (card layout). Hi-Lo card number i uses nonce i. Once the seed is revealed, anyone can
//     recompute the whole outcome; the server cannot change a card after seeing the player's guess.
//   * The proof is an HMAC-SHA256(seed, `${roundId}:${game}:${canonicalJSON(outcome)}`). canonical = object keys sorted
//     recursively, so the proof still verifies after the outcome has been stored in and read back from PostgreSQL jsonb
//     (jsonb does not keep key order).
//   * RNG is server-side only. No client value ever influences a draw.
import { createRng } from "./fair.js";
import { createRoundSeed, floor2, signRoundProof, verifyRoundProof, type RoundProof } from "./engine.js";

export { createRoundSeed };
export const ARCADE_GAMES = ["limbo", "hilo", "rps", "keno", "scratch"] as const;
export type ArcadeGame = (typeof ARCADE_GAMES)[number];
export const isArcadeGame = (g: string): g is ArcadeGame => (ARCADE_GAMES as readonly string[]).includes(g);

// ---------- canonical JSON + proofs ----------
export function canonical<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => canonical(x)) as unknown as T;
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) o[k] = canonical((v as Record<string, unknown>)[k]);
    return o as T;
  }
  return v;
}
export const signArcadeProof = (seed: string, roundId: string, game: ArcadeGame, outcome: unknown, rtp: number): RoundProof =>
  signRoundProof(seed, roundId, game, canonical(outcome), rtp);
export const verifyArcadeProof = (proof: RoundProof, game: ArcadeGame, outcome: unknown): boolean =>
  verifyRoundProof(proof, game, canonical(outcome));

// Recomputes limbo / rps / hilo from the revealed seed. true = every random value in the outcome is what the seed produces.
export function recomputeArcade(game: ArcadeGame, seed: string, roundId: string, rtp: number, outcome: any): boolean {
  try {
    if (game === "limbo") {
      const re = limbo(rtp, outcome.target, seed, roundId);
      return re.detail.roll === outcome.roll && re.detail.win === outcome.win;
    }
    if (game === "rps") {
      const re = rps(rtp, outcome.pick, seed, roundId);
      return re.detail.house === outcome.house && re.detail.result === outcome.result;
    }
    if (game === "keno") {
      const re = keno(rtp, outcome.picks, seed, roundId);
      return sameNums(re.detail.draw, outcome.draw) && sameNums(re.detail.hits, outcome.hits) &&
        re.detail.hitCount === outcome.hitCount && re.detail.multiplier === outcome.multiplier && re.detail.win === outcome.win;
    }
    if (game === "scratch") {
      const re = scratch(rtp, seed, roundId);
      return sameNums(re.detail.grid, outcome.grid) && re.detail.symbol === outcome.symbol &&
        re.detail.multiplier === outcome.multiplier && re.detail.win === outcome.win;
    }
    // hilo: every dealt card must match its draw index, and every step must be consistent with those cards.
    const cards: Card[] = outcome.cards;
    if (!Array.isArray(cards) || !cards.length) return false;
    for (let i = 0; i < cards.length; i++) {
      const c = hiloCard(seed, roundId, i);
      if (c.rank !== cards[i].rank || c.suit !== cards[i].suit) return false;
    }
    let wins = 0;
    for (const st of outcome.steps as any[]) {
      if (st.type === "skip") continue;
      const dir = hiloDirection(cards[st.from].rank, cards[st.to].rank);
      if (st.win !== (dir === st.action)) return false;
      if (st.ways !== hiloWays(cards[st.from].rank, st.action)) return false;
      if (st.win) wins++;
    }
    return wins === outcome.wins;
  } catch {
    return false;
  }
}

// ---------- Mines (seed-derived layout) ----------
// The mine layout is a Fisher-Yates shuffle of tiles 0..24 driven by createRng(seed, roundId, 0); the first `mines` tiles
// are the mines. seedHash is shown when the round opens, so once the seed is revealed anyone can recompute the layout.
// Rounds opened before this release have a random (not seed-derived) layout; they carry no `derived` flag in their state.
export const MINES_TILE_COUNT = 25;
export function minesLayout(seed: string, roundId: string, mines: number): number[] {
  if (!Number.isInteger(mines) || mines < 1 || mines > MINES_TILE_COUNT - 1) throw new RangeError("mines must be 1 - 24");
  const tiles = Array.from({ length: MINES_TILE_COUNT }, (_, i) => i);
  createRng(seed, roundId, 0).shuffle(tiles);
  return tiles.slice(0, mines);
}

// Mines proofs keep the key order of the original signature (mines, picks, hit, expired), not the canonical order.
export function minesProofOutcome(result: any) {
  return {
    mines: result.mines,
    picks: result.picks,
    ...(result.hit !== undefined ? { hit: result.hit } : {}),
    ...(result.expired ? { expired: true } : {}),
  };
}

// true = the layout is exactly what the revealed seed produces and the picks are consistent with it.
export function recomputeMines(seed: string, roundId: string, outcome: any): boolean {
  try {
    const mines: number[] = outcome.mines;
    const picks: number[] = outcome.picks;
    if (!Array.isArray(mines) || !Array.isArray(picks)) return false;
    const layout = minesLayout(seed, roundId, mines.length);
    if (layout.length !== mines.length || layout.some((t, i) => t !== mines[i])) return false;
    if (picks.some((t) => mines.includes(t)) || new Set(picks).size !== picks.length) return false;
    return outcome.hit === undefined || mines.includes(outcome.hit);
  } catch {
    return false;
  }
}

// ---------- Limbo ----------
export const LIMBO_MIN = 1.1;
export const LIMBO_MAX = 100;
const LIMBO_CAP = 100000;
export const isLimboTarget = (t: unknown): t is number =>
  typeof t === "number" && Number.isFinite(t) && t >= LIMBO_MIN && t <= LIMBO_MAX && Math.abs(t * 100 - Math.round(t * 100)) < 1e-6;

// Rolled multiplier for a uniform u in [0,1): floor2(rtp / (1 - u)). P(roll >= x) = rtp / x for every cent value x >= 1,
// so a bet on target t wins with probability rtp/t and pays t: the expected return is exactly rtp for every target.
export const limboRoll = (rtp: number, u: number): number =>
  Math.min(LIMBO_CAP, Math.max(1, floor2(rtp / 100 / (1 - u))));
// Win chance in percent (4 decimals), for display only.
export const limboChance = (rtp: number, target: number): number =>
  Math.floor((rtp / target) * 10000 + 1e-9) / 10000;

export function limbo(rtp: number, target: number, seed: string, roundId: string) {
  if (!isLimboTarget(target)) throw new RangeError("target must be 1.10 - 100.00 in steps of 0.01");
  const roll = limboRoll(rtp, createRng(seed, roundId, 0).next());
  const win = Math.round(roll * 100) >= Math.round(target * 100);
  return {
    multiplier: win ? Math.round(target * 100) / 100 : 0,
    detail: { roll, target: Math.round(target * 100) / 100, win, chance: limboChance(rtp, target) },
  };
}

// ---------- Rock Paper Scissors ----------
export const RPS_PICKS = ["rock", "paper", "scissors"] as const;
export type RpsPick = (typeof RPS_PICKS)[number];
export const isRpsPick = (p: unknown): p is RpsPick => (RPS_PICKS as readonly unknown[]).includes(p);
const RPS_BEATS: Record<RpsPick, RpsPick> = { rock: "scissors", paper: "rock", scissors: "paper" };

// House picks uniformly: win 1/3, tie 1/3 (stake returned, 1.00x push), loss 1/3.
// RTP = (win + 1) / 3  =>  win = 3 * RTP - 1. At RTP 96.67 the win pays 1.90x. Floored at 1.10x so a very low
// admin RTP can never make a "win" pay less than the stake (RTP is then effectively (1.10 + 1) / 3 = 70%).
export const rpsWinMultiplier = (rtp: number): number => Math.max(1.1, floor2((3 * rtp) / 100 - 1));

export function rps(rtp: number, pick: RpsPick, seed: string, roundId: string) {
  if (!isRpsPick(pick)) throw new RangeError("bad pick");
  const house = RPS_PICKS[createRng(seed, roundId, 0).int(3)]!;
  const result: "win" | "tie" | "loss" = house === pick ? "tie" : RPS_BEATS[pick] === house ? "win" : "loss";
  const winMultiplier = rpsWinMultiplier(rtp);
  return {
    multiplier: result === "win" ? winMultiplier : result === "tie" ? 1 : 0,
    detail: { pick, house, result, winMultiplier },
  };
}

// ---------- Hi-Lo ----------
// Endless deck: every card is an independent draw, rank 1 (Ace, lowest) .. 13 (King, highest). Suit is cosmetic.
// Player actions on the current card:  higher (strictly), lower (strictly), equal (same rank), skip (free redraw).
// A guess wins with probability ways/13 where ways = 13 - rank (higher), rank - 1 (lower), 1 (equal).
// Cumulative multiplier after wins w1..wn = RTP / (p1 * ... * pn). The house edge is applied once, exactly as in Mines,
// so for ANY stopping strategy (including skips) the expected return equals the configured RTP.
export const HILO_RANKS = 13;
export const HILO_MAX_SKIPS = 52;
export const HILO_MAX_WINS = 60;
export const HILO_ACTIONS = ["higher", "lower", "equal"] as const;
export type HiLoAction = (typeof HILO_ACTIONS)[number];
export interface Card { rank: number; suit: number }

export const cardLabel = (rank: number): string =>
  rank === 1 ? "A" : rank === 11 ? "J" : rank === 12 ? "Q" : rank === 13 ? "K" : String(rank);
export const publicCard = (c: Card) => ({ rank: c.rank, suit: c.suit, label: cardLabel(c.rank) });

export function hiloCard(seed: string, roundId: string, index: number): Card {
  const r = createRng(seed, roundId, index);
  return { rank: r.int(HILO_RANKS) + 1, suit: r.int(4) };
}
export const hiloWays = (rank: number, action: HiLoAction): number =>
  action === "higher" ? HILO_RANKS - rank : action === "lower" ? rank - 1 : 1;
export const hiloDirection = (from: number, to: number): HiLoAction => (to > from ? "higher" : to < from ? "lower" : "equal");

// Cumulative multiplier after the given winning steps (ways per winning guess). 0 before the first win.
export function hiloMultiplier(rtp: number, ways: number[]): number {
  if (!ways.length) return 0;
  let m = rtp / 100;
  for (const w of ways) m *= HILO_RANKS / w;
  return floor2(m);
}

export function hiloOptions(rtp: number, rank: number, chain: number[]) {
  const out: Record<HiLoAction, { available: boolean; chance: number; multiplier: number }> = {} as any;
  for (const a of HILO_ACTIONS) {
    const w = hiloWays(rank, a);
    out[a] = w > 0
      ? { available: true, chance: Math.floor((w / HILO_RANKS) * 1e6) / 1e4, multiplier: hiloMultiplier(rtp, [...chain, w]) }
      : { available: false, chance: 0, multiplier: 0 };
  }
  return out;
}

export interface HiLoStep {
  type: "guess" | "skip";
  from: number;          // card index before
  to: number;            // card index dealt
  action?: HiLoAction;   // guess only
  win?: boolean;         // guess only
  ways?: number;         // guess only
}
export interface HiLoState {
  seed: string;
  seedHash: string;
  cards: Card[];
  chain: number[];       // ways of every winning guess so far
  steps: HiLoStep[];
  skips: number;
  last?: { key: string; payload: unknown };  // result of the latest keyed action (idempotent retries)
}

// What the player may see while the round is open. Never contains the seed.
export function hiloOpenView(p: { roundId: string; bet: number; rtp: number; state: HiLoState; balance?: string | number }) {
  const { state: s } = p;
  const cur = s.cards[s.cards.length - 1]!;
  const mult = hiloMultiplier(p.rtp, s.chain);
  return {
    roundId: p.roundId,
    game: "hilo",
    status: "open",
    bet: p.bet,
    card: publicCard(cur),
    cardIndex: s.cards.length - 1,
    cards: s.cards.map(publicCard),
    wins: s.chain.length,
    multiplier: mult,
    canCashout: s.chain.length > 0,
    options: hiloOptions(p.rtp, cur.rank, s.chain),
    skips: s.skips,
    skipsLeft: HILO_MAX_SKIPS - s.skips,
    steps: s.steps,
    seedHash: s.seedHash,
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
}

// ---------- Keno ----------
// The player picks 1-10 numbers from 1-40. The server draws 10 distinct numbers: a Fisher-Yates shuffle of 1..40 driven by
// createRng(seed, roundId, 0), first 10 are the draw. hits = how many picks were drawn (hypergeometric).
// P(h hits | n picks) = C(n,h) * C(40-n, 10-h) / C(40,10).
export const KENO_POOL = 40;
export const KENO_DRAWS = 10;
export const KENO_MAX_PICKS = 10;
export const KENO_CAP = 1000; // largest multiplier any tier may pay (the all-hits tier)
// Each tier below the top may pay at most 60% of the tier above it, so multipliers always rise strictly with the hits.
const kenoCap = (picks: number, hits: number): number => floor2(KENO_CAP * Math.pow(0.6, picks - hits));
// Fewest hits that pay, by number of picks (index = picks). Below this a round pays 0.
const KENO_MIN_HIT = [0, 1, 2, 2, 2, 3, 3, 4, 4, 5, 5] as const;
const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
};
export const kenoProb = (picks: number, hits: number): number =>
  (choose(picks, hits) * choose(KENO_POOL - picks, KENO_DRAWS - hits)) / choose(KENO_POOL, KENO_DRAWS);
export const isKenoPicks = (p: unknown): p is number[] =>
  Array.isArray(p) && p.length >= 1 && p.length <= KENO_MAX_PICKS &&
  p.every((x) => Number.isInteger(x) && x >= 1 && x <= KENO_POOL) && new Set(p).size === p.length;
const sameNums = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

// Multiplier by number of hits (index = hits, length picks + 1). Paying tiers split the RTP with weights 1, 1/2, 1/4, ...
// (the rarer the tier the smaller its share), multiplier = share * RTP / P(h), floored to cents. Tiers that would pay more
// than their cap (kenoCap) are held at the cap and their unused share goes to the other tiers, so the table still returns the RTP
// (minus at most a cent per tier of flooring).
export function kenoTable(rtp: number, picks: number): number[] {
  if (!Number.isInteger(picks) || picks < 1 || picks > KENO_MAX_PICKS) throw new RangeError("picks must be 1 - 10");
  const min = KENO_MIN_HIT[picks]!;
  const hs: number[] = [];
  for (let h = min; h <= picks; h++) hs.push(h);
  const w = (h: number) => Math.pow(0.5, h - min);
  const capped = new Set<number>();
  let m: Record<number, number> = {};
  for (;;) {
    let budget = rtp / 100;
    for (const h of capped) budget -= kenoCap(picks, h) * kenoProb(picks, h);
    const free = hs.filter((h) => !capped.has(h));
    const wsum = free.reduce((s, h) => s + w(h), 0);
    m = {};
    for (const h of capped) m[h] = kenoCap(picks, h);
    let again = false;
    for (const h of free) {
      m[h] = (budget * w(h)) / wsum / kenoProb(picks, h);
      if (m[h]! > kenoCap(picks, h)) { capped.add(h); again = true; }
    }
    if (!again) break;
  }
  const out = new Array<number>(picks + 1).fill(0);
  for (const h of hs) out[h] = floor2(Math.min(kenoCap(picks, h), m[h]!));
  return out;
}
export const kenoExpectedReturn = (rtp: number, picks: number): number =>
  kenoTable(rtp, picks).reduce((s, mult, h) => s + mult * kenoProb(picks, h), 0);

export function kenoDraw(seed: string, roundId: string): number[] {
  const nums = Array.from({ length: KENO_POOL }, (_, i) => i + 1);
  createRng(seed, roundId, 0).shuffle(nums);
  return nums.slice(0, KENO_DRAWS).sort((a, b) => a - b);
}
export function keno(rtp: number, picks: number[], seed: string, roundId: string) {
  if (!isKenoPicks(picks)) throw new RangeError("pick 1 - 10 different numbers from 1 - 40");
  const sorted = [...picks].sort((a, b) => a - b);
  const draw = kenoDraw(seed, roundId);
  const hits = sorted.filter((n) => draw.includes(n));
  const multiplier = kenoTable(rtp, sorted.length)[hits.length]!;
  return { multiplier, detail: { picks: sorted, draw, hits, hitCount: hits.length, multiplier, win: multiplier > 0 } };
}

// ---------- Scratch card ----------
// A 3x3 card with 6 symbols (0..5). Three of the same symbol win that symbol's prize; no other symbol ever appears 3 times
// and a card never has two prizes. The prize tier is drawn first (u from nonce 0, cumulative SCRATCH_TIERS probabilities),
// then the card is laid out from the shuffle driven by nonce 1. The client only uncovers a card that is already settled.
export const SCRATCH_CELLS = 9;
export const SCRATCH_SYMBOLS = 6;
// Base multipliers and probabilities. Multipliers are scaled by RTP / baseEV, so the table returns exactly the RTP.
const SCRATCH_BASE = [
  { m: 2, p: 0.18 }, { m: 3, p: 0.06 }, { m: 5, p: 0.03 }, { m: 10, p: 0.012 }, { m: 50, p: 0.003 }, { m: 1000, p: 0.0002 },
] as const;
const SCRATCH_BASE_EV = SCRATCH_BASE.reduce((s, t) => s + t.m * t.p, 0);
export const SCRATCH_MIN_WIN = 1.1; // a "win" never pays less than the stake (applies only at very low RTP)
export function scratchTable(rtp: number): { symbol: number; multiplier: number; p: number }[] {
  const k = rtp / 100 / SCRATCH_BASE_EV;
  return SCRATCH_BASE.map((t, symbol) => ({ symbol, multiplier: Math.max(SCRATCH_MIN_WIN, floor2(t.m * k)), p: t.p }));
}
export const scratchExpectedReturn = (rtp: number): number => scratchTable(rtp).reduce((s, t) => s + t.multiplier * t.p, 0);

// The prize tier for a uniform u in [0,1): a symbol index, or null for a card with no prize.
export function scratchTier(u: number): number | null {
  let acc = 0;
  for (let i = 0; i < SCRATCH_BASE.length; i++) {
    acc += SCRATCH_BASE[i]!.p;
    if (u < acc) return i;
  }
  return null;
}
export function scratchGrid(seed: string, roundId: string, tier: number | null): number[] {
  const rng = createRng(seed, roundId, 1);
  // two of every symbol is the most any symbol may show on a losing card
  const pool: number[] = [];
  for (let s = 0; s < SCRATCH_SYMBOLS; s++) if (s !== tier) pool.push(s, s);
  rng.shuffle(pool);
  const cells = tier === null ? pool.slice(0, SCRATCH_CELLS) : [tier, tier, tier, ...pool.slice(0, SCRATCH_CELLS - 3)];
  return rng.shuffle(cells);
}
// The winning symbol of a grid (exactly one symbol 3 times) or null. Used to prove the grid and the prize agree.
export function scratchWinner(grid: number[]): number | null {
  const n = new Array<number>(SCRATCH_SYMBOLS).fill(0);
  for (const s of grid) n[s]!++;
  const w = n.map((c, s) => (c >= 3 ? s : -1)).filter((s) => s >= 0);
  return w.length === 1 && n[w[0]!] === 3 ? w[0]! : null;
}
export function scratch(rtp: number, seed: string, roundId: string) {
  const tier = scratchTier(createRng(seed, roundId, 0).next());
  const grid = scratchGrid(seed, roundId, tier);
  const symbol = scratchWinner(grid);
  const multiplier = symbol === null ? 0 : scratchTable(rtp)[symbol]!.multiplier;
  return { multiplier, detail: { grid, symbol, multiplier, win: symbol !== null } };
}
