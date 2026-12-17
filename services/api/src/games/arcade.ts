// Pure game math + fairness for the arcade games: Limbo, Hi-Lo, Rock Paper Scissors, Keno and Scratch. No database access here.
//
// Fairness model (same trust model as the older games, but now independently re-computable):
//   * The server creates a random round seed. Its SHA-256 (seedHash) is the commitment; it is shown to the player
//     as soon as a round is open (Hi-Lo) and together with the result for instant rounds (Limbo, RPS).
//   * Every random value is DERIVED from that seed: createRng(seed, roundId, nonce) = HMAC-SHA256 stream
//     (see fair.ts). Limbo and RPS use nonce 0. Hi-Lo card number i uses nonce i. Once the seed is revealed, anyone can
//     recompute the whole outcome; the server cannot change a card after seeing the player's guess.
//   * The proof is an HMAC-SHA256(seed, `${roundId}:${game}:${canonicalJSON(outcome)}`). canonical = object keys sorted
//     recursively, so the proof still verifies after the outcome has been stored in and read back from PostgreSQL jsonb
//     (jsonb does not keep key order).
//   * RNG is server-side only. No client value ever influences a draw.
import { createRng } from "./fair.js";
import { createRoundSeed, floor2, signRoundProof, verifyRoundProof, type RoundProof } from "./engine.js";
import { recomputeRoadCross } from "./roadCross.js";

export { createRoundSeed };
export const ARCADE_GAMES = ["limbo", "hilo", "rps", "keno", "scratch", "tank", "roadcross", "towers"] as const;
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

// Recomputes limbo / rps / keno / scratch / hilo from the revealed seed. true = every random value in the outcome is what the seed produces.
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
      if (outcome.risk !== undefined) {
        // 20-draw round (Classic / Low / High): the draw, the hits AND the paytable multiplier must all be what the seed and the rtp give.
        const re = kenoV2(rtp, outcome.picks, outcome.risk, seed, roundId);
        const d = re.detail;
        return JSON.stringify(d.picks) === JSON.stringify(outcome.picks) && d.risk === outcome.risk &&
          JSON.stringify(d.drawn) === JSON.stringify(outcome.drawn) && JSON.stringify(d.hits) === JSON.stringify(outcome.hits) &&
          d.hitCount === outcome.hitCount && re.multiplier === outcome.multiplier;
      }
      // Rounds played before risk levels existed (10 numbers drawn, one paytable) are still verified the old way.
      const re = keno(rtp, outcome.picks, seed, roundId);
      return JSON.stringify(re.detail.drawn) === JSON.stringify(outcome.drawn) && JSON.stringify(re.detail.hits) === JSON.stringify(outcome.hits);
    }
    if (game === "scratch") {
      const re = scratch(rtp, seed, roundId);
      return JSON.stringify(re.detail.grid) === JSON.stringify(outcome.grid) && re.detail.win === outcome.win && re.detail.symbol === outcome.symbol;
    }
    if (game === "tank") return recomputeTank(seed, roundId, rtp, outcome);
    if (game === "roadcross") return recomputeRoadCross(seed, roundId, rtp, outcome);
    if (game === "towers") return recomputeTowers(seed, roundId, rtp, outcome);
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
// 40 numbers, the house draws 10, the player picks 1 - 10 different numbers. Draw = partial Fisher-Yates shuffle of 1..40
// driven by createRng(seed, roundId, 0), first 10 are the draw (independent of the picks, so nothing the client sends
// influences it). hits = picks that were drawn. P(hits = k | n picks) = C(10,k) * C(30,n-k) / C(40,n) (hypergeometric).
//
// Paytable (derived from the RTP, nothing hard-coded per RTP): hits >= KENO_MIN_HITS[n] pay, fewer hits pay 0. The expected
// return R = rtp / 100 is split equally between the paying hit counts; a hit count can never carry more than
// P(k) * KENO_MAX_MULTIPLIER (the 1000x cap), the surplus of a capped tier is shared by the remaining tiers.
// multiplier(k) = floor2(share(k) / P(k)). So the expected return equals rtp up to cent rounding (never above it).
export const KENO_POOL = 40;
export const KENO_DRAWN = 10;
export const KENO_MAX_PICKS = 10;
export const KENO_MAX_MULTIPLIER = 1000;
const KENO_MIN_HITS = [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5] as const; // index = number of picks

export const isKenoPicks = (p: unknown): p is number[] =>
  Array.isArray(p) && p.length >= 1 && p.length <= KENO_MAX_PICKS &&
  p.every((n) => Number.isInteger(n) && n >= 1 && n <= KENO_POOL) && new Set(p).size === p.length;

const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; // every step is an exact integer
  return r;
};
export const kenoHitChance = (picks: number, hits: number): number =>
  (choose(KENO_DRAWN, hits) * choose(KENO_POOL - KENO_DRAWN, picks - hits)) / choose(KENO_POOL, picks);

// Multiplier for every possible hit count 0..picks (0 = no payout).
export function kenoPaytable(rtp: number, picks: number): number[] {
  if (!Number.isInteger(picks) || picks < 1 || picks > KENO_MAX_PICKS) throw new RangeError("picks must be 1 - 10");
  const table = new Array<number>(picks + 1).fill(0);
  const tiers: { hits: number; p: number; alloc: number }[] = [];
  for (let k = KENO_MIN_HITS[picks]!; k <= picks; k++) tiers.push({ hits: k, p: kenoHitChance(picks, k), alloc: 0 });
  let left = rtp / 100;
  let open = tiers;
  while (open.length && left > 1e-12) {
    const each = left / open.length;
    const still: typeof tiers = [];
    let capped = false;
    for (const t of open) {
      const room = t.p * KENO_MAX_MULTIPLIER - t.alloc;
      if (each >= room) { t.alloc += room; left -= room; capped = true; } else still.push(t);
    }
    if (!capped) { for (const t of open) t.alloc += each; break; }
    open = still;
  }
  for (const t of tiers) table[t.hits] = Math.min(KENO_MAX_MULTIPLIER, floor2(t.alloc / t.p));
  return table;
}
// Expected return of one pick count (0..1 scale), for tests and the odds endpoint.
export const kenoExpectedReturn = (rtp: number, picks: number): number =>
  kenoPaytable(rtp, picks).reduce((s, m, k) => s + m * kenoHitChance(picks, k), 0);

export function keno(rtp: number, picks: number[], seed: string, roundId: string) {
  if (!isKenoPicks(picks)) throw new RangeError("pick 1 - 10 different numbers from 1 - 40");
  const pool = Array.from({ length: KENO_POOL }, (_, i) => i + 1);
  createRng(seed, roundId, 0).shuffle(pool);
  const drawn = pool.slice(0, KENO_DRAWN).sort((x, y) => x - y);
  const sorted = [...picks].sort((x, y) => x - y);
  const hits = sorted.filter((n) => drawn.includes(n));
  const multiplier = kenoPaytable(rtp, sorted.length)[hits.length] ?? 0;
  return { multiplier, detail: { picks: sorted, drawn, hits, hitCount: hits.length } };
}

// ---------- Keno with risk levels (20 numbers drawn) ----------
// Same 40-number pool and 1 - 10 picks, but the house draws 20 numbers and the player chooses a risk level: classic, low or high.
// Draw = partial Fisher-Yates shuffle of 1..40 driven by createRng(seed, roundId, 0), first 20 are the draw. It never depends
// on the picks or the risk, so nothing the client sends influences it. P(hits = k | n picks) = C(20,k) * C(20,n-k) / C(40,n).
//
// Paytable for (risk, n picks), derived from the RTP, nothing hard-coded per RTP:
//   * a hit count pays only from kenoMinHitsV2(risk, n) upwards, fewer hits pay 0;
//   * the SHAPE is g(k) = P(max(k, mode))^-alpha (mode = most likely hit count, so g never falls as hits rise). alpha is 0.6 for
//     low (flatter: pays more often, smaller top prize), 1 for classic (equal share of the RTP per paying hit count) and 1.4
//     for high (steeper: pays rarely, big top prize);
//   * multiplier(k) = scale * g(k) with ONE scale chosen so that the expected return is exactly rtp / 100. A tier that would pass
//     KENO_MAX_MULTIPLIER is held at the cap and the scale is recomputed for the rest. Multipliers are floored to cents, so the
//     expected return is never above the RTP and at most 0.01 below it.
export const KENO_RISKS = ["classic", "low", "high"] as const;
export type KenoRisk = (typeof KENO_RISKS)[number];
export const isKenoRisk = (r: unknown): r is KenoRisk => (KENO_RISKS as readonly unknown[]).includes(r);
export const KENO_DRAWN_V2 = 20;
const KENO_ALPHA: Record<KenoRisk, number> = { low: 0.6, classic: 1, high: 1.4 };

export const kenoHitChanceV2 = (picks: number, hits: number): number =>
  (choose(KENO_DRAWN_V2, hits) * choose(KENO_POOL - KENO_DRAWN_V2, picks - hits)) / choose(KENO_POOL, picks);
const kenoModeHitsV2 = (picks: number): number => Math.floor((picks + 1) / 2);
export function kenoMinHitsV2(risk: KenoRisk, picks: number): number {
  const half = Math.ceil(picks / 2);
  const m = risk === "low" ? half - 1 : risk === "high" ? half + 1 : half;
  return Math.min(picks, Math.max(1, m));
}

// Multiplier for every possible hit count 0..picks (0 = no payout).
export function kenoPaytableV2(rtp: number, picks: number, risk: KenoRisk): number[] {
  if (!Number.isInteger(picks) || picks < 1 || picks > KENO_MAX_PICKS) throw new RangeError("picks must be 1 - 10");
  if (!isKenoRisk(risk)) throw new RangeError("risk must be classic, low or high");
  const table = new Array<number>(picks + 1).fill(0);
  const mode = kenoModeHitsV2(picks);
  const tiers: { hits: number; p: number; g: number; m: number }[] = [];
  for (let k = kenoMinHitsV2(risk, picks); k <= picks; k++) {
    tiers.push({ hits: k, p: kenoHitChanceV2(picks, k), g: Math.pow(kenoHitChanceV2(picks, Math.max(k, mode)), -KENO_ALPHA[risk]), m: 0 });
  }
  let budget = rtp / 100;
  let open = tiers;
  while (open.length && budget > 1e-12) {
    const scale = budget / open.reduce((sum, t) => sum + t.p * t.g, 0);
    const over = open.filter((t) => scale * t.g > KENO_MAX_MULTIPLIER);
    if (!over.length) { for (const t of open) t.m = scale * t.g; break; }
    for (const t of over) { t.m = KENO_MAX_MULTIPLIER; budget -= t.p * t.m; }
    open = open.filter((t) => !over.includes(t));
  }
  for (const t of tiers) table[t.hits] = Math.min(KENO_MAX_MULTIPLIER, floor2(t.m));
  return table;
}
// Expected return of one (risk, pick count), 0..1 scale, for tests and the odds endpoint.
export const kenoExpectedReturnV2 = (rtp: number, picks: number, risk: KenoRisk): number =>
  kenoPaytableV2(rtp, picks, risk).reduce((sum, m, k) => sum + m * kenoHitChanceV2(picks, k), 0);

export function kenoV2(rtp: number, picks: number[], risk: KenoRisk, seed: string, roundId: string) {
  if (!isKenoPicks(picks)) throw new RangeError("pick 1 - 10 different numbers from 1 - 40");
  if (!isKenoRisk(risk)) throw new RangeError("risk must be classic, low or high");
  const pool = Array.from({ length: KENO_POOL }, (_, i) => i + 1);
  createRng(seed, roundId, 0).shuffle(pool);
  const drawn = pool.slice(0, KENO_DRAWN_V2).sort((x, y) => x - y);
  const sorted = [...picks].sort((x, y) => x - y);
  const hits = sorted.filter((n) => drawn.includes(n));
  const multiplier = kenoPaytableV2(rtp, sorted.length, risk)[hits.length] ?? 0;
  // multiplier is part of the signed outcome, so /games/verify can also check the paytable lookup, not only the draw.
  return { multiplier, detail: { picks: sorted, risk, drawn, hits, hitCount: hits.length, multiplier } };
}

// The multiplier a stored Keno round must carry: the paytable entry for (rtp it was played under, picks, risk, hit count).
// /games/verify compares this with game_rounds.multiplier, so a changed payout column is caught, not only a changed draw.
// null = the outcome is malformed and cannot be priced.
export function kenoStoredMultiplier(rtp: number, outcome: any): number | null {
  try {
    const n = outcome.picks.length, k = outcome.hitCount;
    const table = outcome.risk !== undefined ? kenoPaytableV2(rtp, n, outcome.risk) : kenoPaytable(rtp, n);
    return Number.isInteger(k) ? (table[k] ?? null) : null;
  } catch { return null; }
}

// ---------- Tank (stages 1 - 15, cash out any time) ----------
// The player's tank fights through up to TANK_STAGES stages. Before each stage the player decides: advance (risk it) or cash out.
// Stage k is survived with probability TANK_SURVIVE[k-1] (93% at stage 1, 2 points lower per stage, 65% at stage 15). The roll for
// stage k is createRng(seed, roundId, k).next(), fixed by the committed seed before the round starts, so advancing, cashing out
// or the timing of a request can never change it, and nothing the client sends is used.
// Paying k cleared stages: multiplier(k) = floor2(rtp / 100 / P(clear k stages)). Because the multiplier is the RTP divided by the
// chance of reaching it, every stopping strategy has the same expected return, exactly the configured payout percent (50 - 100).
export const TANK_STAGES = 15;
export const TANK_SURVIVE: readonly number[] = Array.from({ length: TANK_STAGES }, (_, i) => (93 - 2 * i) / 100);
// Super admin payout percent (the winner return percentage = game_settings.rtp): 50 - 100 inclusive, at most 2 decimals.
export const TANK_PAYOUT_MIN = 50;
export const TANK_PAYOUT_MAX = 100;
export function tankPayoutPercent(n: unknown): number {
  if (typeof n !== "number" || !Number.isFinite(n)) throw new RangeError("payoutPercent must be a number");
  if (n < TANK_PAYOUT_MIN || n > TANK_PAYOUT_MAX) throw new RangeError(`Payout percent must be between ${TANK_PAYOUT_MIN} and ${TANK_PAYOUT_MAX}`);
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw new RangeError("Use at most 2 decimal places");
  return Math.round(n * 100) / 100;
}
export type TankEnd = "loss" | "cashout" | "clear" | "cap" | "expired";
export const TANK_ENDS: readonly TankEnd[] = ["loss", "cashout", "clear", "cap", "expired"];

export const tankRoll = (seed: string, roundId: string, stage: number): number => createRng(seed, roundId, stage).next();
export const tankSurvives = (seed: string, roundId: string, stage: number): boolean => tankRoll(seed, roundId, stage) < TANK_SURVIVE[stage - 1]!;
// Chance of clearing the first `stage` stages in a row (stage 0 = 1).
export function tankClearChance(stage: number): number {
  let p = 1;
  for (let i = 0; i < stage; i++) p *= TANK_SURVIVE[i]!;
  return p;
}
// Multiplier after `stage` cleared stages. 0 before the first one.
export function tankMultiplier(rtp: number, stage: number): number {
  if (!Number.isInteger(stage) || stage < 0 || stage > TANK_STAGES) throw new RangeError(`stage must be 0 - ${TANK_STAGES}`);
  return stage === 0 ? 0 : floor2(rtp / 100 / tankClearChance(stage));
}
// The whole ladder for the odds endpoint / the game screen.
export const tankLadder = (rtp: number) =>
  Array.from({ length: TANK_STAGES }, (_, i) => ({
    stage: i + 1,
    surviveChance: Math.round(TANK_SURVIVE[i]! * 10000) / 100,
    clearChance: Math.floor(tankClearChance(i + 1) * 1e6) / 1e4,
    multiplier: tankMultiplier(rtp, i + 1),
  }));

export interface TankStep { stage: number; win: boolean }
export interface TankState {
  seed: string; seedHash: string;
  stage: number;                               // stages cleared so far
  steps: TankStep[];
  last?: { key: string; payload: unknown };    // result of the latest keyed action (idempotent retries)
}
// What the player may see while the round is open. Never contains the seed or a future roll.
export function tankOpenView(p: { roundId: string; bet: number; rtp: number; state: TankState; balance?: string | number }) {
  const s = p.state;
  const next = s.stage < TANK_STAGES
    ? { stage: s.stage + 1, surviveChance: Math.round(TANK_SURVIVE[s.stage]! * 10000) / 100, multiplier: tankMultiplier(p.rtp, s.stage + 1) }
    : null;
  return {
    roundId: p.roundId,
    game: "tank",
    status: "open",
    bet: p.bet,
    stage: s.stage,
    stages: TANK_STAGES,
    multiplier: tankMultiplier(p.rtp, s.stage),
    canCashout: s.stage > 0,
    next,
    steps: s.steps,
    seedHash: s.seedHash,
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
}
// The multiplier a finished round must have been settled with: 0 after a loss, 1 for a refunded round, else the ladder value.
export const tankSettledMultiplier = (rtp: number, end: TankEnd, cleared: number): number =>
  end === "loss" ? 0 : end === "expired" && cleared === 0 ? 1 : tankMultiplier(rtp, cleared);

// outcome = { steps, stages (cleared), end, multiplier }. Every roll must be what the seed gives for that stage.
export function recomputeTank(seed: string, roundId: string, rtp: number, outcome: any): boolean {
  try {
    const steps: TankStep[] = outcome.steps;
    const end: TankEnd = outcome.end;
    if (!Array.isArray(steps) || !TANK_ENDS.includes(end) || steps.length > TANK_STAGES) return false;
    let cleared = 0;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i]!;
      if (st.stage !== i + 1) return false;                              // stages are played in order, none skipped
      if (st.win !== tankSurvives(seed, roundId, st.stage)) return false; // the roll is the seed's roll
      if (st.win) cleared++;
      else if (i !== steps.length - 1) return false;                      // nothing after a loss
    }
    const lost = steps.length > 0 && !steps[steps.length - 1]!.win;
    if ((end === "loss") !== lost) return false;
    if (outcome.stages !== cleared) return false;
    if (end === "clear" && cleared !== TANK_STAGES) return false;
    if ((end === "cashout" || end === "cap") && cleared < 1) return false;
    return outcome.multiplier === tankSettledMultiplier(rtp, end, cleared);
  } catch {
    return false;
  }
}

// ---------- Towers (8 rows, pick a tile per row, cash out any time) ----------
// The player climbs a tower of TOWERS_ROWS rows. Every row has `width` tiles and `traps` of them are traps. The player picks ONE tile per
// row: a safe tile climbs to the next row, a trap ends the round. Difficulty fixes width and traps (easy 4/1, medium 3/1, hard 2/1, expert 3/2).
// The trap tiles of row k are fixed by the committed seed before the round starts: a partial Fisher-Yates shuffle driven by
// createRng(seed, roundId, k). Nothing the client sends (not the tile, not the timing) is used to draw anything; the tile only
// decides whether the player stepped on one of the traps the seed already chose. The row being played is always the next one in order,
// chosen by the server, never by the client.
// Paying k cleared rows: multiplier(k) = floor2(rtp / 100 / P(clear k rows)) with P = (safe / width)^k, so every stopping strategy has
// the same expected return: the configured payout percent (50 - 100).
export const TOWERS_ROWS = 8;
export const TOWERS_LEVELS = {
  easy: { width: 4, traps: 1 },
  medium: { width: 3, traps: 1 },
  hard: { width: 2, traps: 1 },
  expert: { width: 3, traps: 2 },
} as const;
export type TowersLevel = keyof typeof TOWERS_LEVELS;
export const TOWERS_LEVEL_IDS = ["easy", "medium", "hard", "expert"] as const;
export const isTowersLevel = (x: unknown): x is TowersLevel => typeof x === "string" && (TOWERS_LEVEL_IDS as readonly string[]).includes(x);
export type TowersEnd = "loss" | "cashout" | "clear" | "cap" | "expired";
export const TOWERS_ENDS: readonly TowersEnd[] = ["loss", "cashout", "clear", "cap", "expired"];

/** Trap tile indexes (sorted) of one row, derived from the round seed. */
export function towersTraps(seed: string, roundId: string, level: TowersLevel, row: number): number[] {
  const { width, traps } = TOWERS_LEVELS[level];
  const r = createRng(seed, roundId, row);
  const pool = Array.from({ length: width }, (_, i) => i);
  for (let i = 0; i < traps; i++) {
    const j = i + r.int(width - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, traps).sort((a, b) => a - b);
}
/** The whole tower (every row's traps). Only sent to the player once the round is settled. */
export const towersLayout = (seed: string, roundId: string, level: TowersLevel): number[][] =>
  Array.from({ length: TOWERS_ROWS }, (_, row) => towersTraps(seed, roundId, level, row));

export const towersSafeChance = (level: TowersLevel): number => {
  const { width, traps } = TOWERS_LEVELS[level];
  return (width - traps) / width;
};
export function towersClearChance(level: TowersLevel, rows: number): number {
  let p = 1;
  for (let i = 0; i < rows; i++) p *= towersSafeChance(level);
  return p;
}
// Multiplier after `rows` cleared rows. 0 before the first one.
export function towersMultiplier(rtp: number, level: TowersLevel, rows: number): number {
  if (!Number.isInteger(rows) || rows < 0 || rows > TOWERS_ROWS) throw new RangeError(`rows must be 0 - ${TOWERS_ROWS}`);
  return rows === 0 ? 0 : floor2(rtp / 100 / towersClearChance(level, rows));
}
export const towersLadder = (rtp: number, level: TowersLevel) =>
  Array.from({ length: TOWERS_ROWS }, (_, i) => ({
    row: i + 1,
    clearChance: Math.floor(towersClearChance(level, i + 1) * 1e6) / 1e4,
    multiplier: towersMultiplier(rtp, level, i + 1),
  }));

export interface TowersPick { row: number; tile: number; safe: boolean }
export interface TowersState {
  seed: string; seedHash: string;
  level: TowersLevel;
  stage: number;                               // rows cleared so far
  picks: TowersPick[];
  last?: { key: string; payload: unknown };    // result of the latest keyed action (idempotent retries)
}
// What the player may see while the round is open: the rows already climbed (with their traps) and the odds of the next row.
// Never the seed and never the traps of a row that has not been played.
export function towersOpenView(p: { roundId: string; bet: number; rtp: number; state: TowersState; balance?: string | number }) {
  const s = p.state;
  const { width, traps } = TOWERS_LEVELS[s.level];
  const next = s.stage < TOWERS_ROWS
    ? { row: s.stage, safeChance: Math.round(towersSafeChance(s.level) * 10000) / 100, multiplier: towersMultiplier(p.rtp, s.level, s.stage + 1) }
    : null;
  return {
    roundId: p.roundId,
    game: "towers",
    status: "open",
    bet: p.bet,
    level: s.level,
    width,
    traps,
    rows: TOWERS_ROWS,
    stage: s.stage,
    multiplier: towersMultiplier(p.rtp, s.level, s.stage),
    canCashout: s.stage > 0,
    next,
    cleared: s.picks.filter((x) => x.safe).map((x) => ({ row: x.row, tile: x.tile, traps: towersTraps(s.seed, p.roundId, s.level, x.row) })),
    seedHash: s.seedHash,
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
}
// The multiplier a finished round must have been settled with: 0 after a loss, 1 for a refunded round, else the ladder value.
export const towersSettledMultiplier = (rtp: number, level: TowersLevel, end: TowersEnd, cleared: number): number =>
  end === "loss" ? 0 : end === "expired" && cleared === 0 ? 1 : towersMultiplier(rtp, level, cleared);

// outcome = { level, picks, cleared, end, multiplier, layout }. Every pick must be what the seed's traps say, and the layout must be the seed's.
export function recomputeTowers(seed: string, roundId: string, rtp: number, outcome: any): boolean {
  try {
    const level = outcome.level;
    if (!isTowersLevel(level)) return false;
    const picks: TowersPick[] = outcome.picks;
    const end: TowersEnd = outcome.end;
    if (!Array.isArray(picks) || !TOWERS_ENDS.includes(end) || picks.length > TOWERS_ROWS) return false;
    const { width } = TOWERS_LEVELS[level];
    let cleared = 0;
    for (let i = 0; i < picks.length; i++) {
      const p = picks[i]!;
      if (p.row !== i) return false;                                              // rows are played in order, none skipped
      if (!Number.isInteger(p.tile) || p.tile < 0 || p.tile >= width) return false;
      const safe = !towersTraps(seed, roundId, level, i).includes(p.tile);
      if (p.safe !== safe) return false;                                          // the trap is the seed's trap
      if (safe) cleared++;
      else if (i !== picks.length - 1) return false;                              // nothing after a loss
    }
    const lost = picks.length > 0 && !picks[picks.length - 1]!.safe;
    if ((end === "loss") !== lost) return false;
    if (outcome.cleared !== cleared) return false;
    if (end === "clear" && cleared !== TOWERS_ROWS) return false;
    if ((end === "cashout" || end === "cap") && cleared < 1) return false;
    if (JSON.stringify(outcome.layout) !== JSON.stringify(towersLayout(seed, roundId, level))) return false;
    return outcome.multiplier === towersSettledMultiplier(rtp, level, end, cleared);
  } catch {
    return false;
  }
}

// ---------- Scratch ----------
// A 3 x 3 card. Three equal symbols win that symbol's prize, otherwise the card loses. The prizes are fixed (so the page can
// show the prize list); the RTP only changes how often each prize is won:  P(tier i) = c * w_i  with
// c = (rtp / 100) / sum(w_i * prize_i)  =>  the expected return is exactly rtp for every RTP up to 100.
// One uniform u = createRng(seed, roundId, 0).next() picks the tier (or a loss). The grid is cosmetic but derived from the
// seed too (nonce 1): a winning card shows exactly three of the prize symbol and no other symbol more than twice, a
// losing card shows no symbol more than twice.
export const SCRATCH_SYMBOLS = ["s1", "s2", "s3", "s4", "s5", "s6"] as const;
export const SCRATCH_PRIZES = [2, 5, 10, 50, 200, 1000] as const;
const SCRATCH_WEIGHTS = [1000, 300, 100, 20, 4, 0.5] as const;
export const SCRATCH_CELLS = 9;

export function scratchChances(rtp: number): number[] {
  const c = rtp / 100 / SCRATCH_WEIGHTS.reduce((s, w, i) => s + w * SCRATCH_PRIZES[i]!, 0);
  return SCRATCH_WEIGHTS.map((w) => c * w);
}
// -1 = no prize.
export function scratchTier(rtp: number, u: number): number {
  let acc = 0;
  const p = scratchChances(rtp);
  for (let i = 0; i < p.length; i++) { acc += p[i]!; if (u < acc) return i; }
  return -1;
}
export function scratchGrid(seed: string, roundId: string, tier: number): string[] {
  const rng = createRng(seed, roundId, 1);
  const pool: number[] = [];
  for (let s = 0; s < SCRATCH_SYMBOLS.length; s++) if (s !== tier) pool.push(s, s); // every other symbol at most twice
  rng.shuffle(pool);
  const cells = tier >= 0 ? [tier, tier, tier, ...pool.slice(0, SCRATCH_CELLS - 3)] : pool.slice(0, SCRATCH_CELLS);
  rng.shuffle(cells);
  return cells.map((i) => SCRATCH_SYMBOLS[i]!);
}
export function scratch(rtp: number, seed: string, roundId: string) {
  const tier = scratchTier(rtp, createRng(seed, roundId, 0).next());
  const win = tier >= 0;
  return {
    multiplier: win ? SCRATCH_PRIZES[tier]! : 0,
    detail: { grid: scratchGrid(seed, roundId, tier), win, symbol: win ? SCRATCH_SYMBOLS[tier]! : null },
  };
}
// The multiplier a stored scratch outcome must have been paid with: its symbol's prize, 0 for a losing card.
// null = the outcome is malformed (used by GET /games/verify to check the stored multiplier and payout).
export function scratchStoredMultiplier(outcome: any): number | null {
  if (!outcome || typeof outcome.win !== "boolean") return null;
  if (!outcome.win) return outcome.symbol === null ? 0 : null;
  const i = (SCRATCH_SYMBOLS as readonly string[]).indexOf(outcome.symbol);
  return i >= 0 ? SCRATCH_PRIZES[i]! : null;
}
