// Pure game math. Every game uses the same fixed RTP for every player.
// Randomness comes only from the server's crypto generator.
import { createHash, createHmac, randomInt, randomBytes, timingSafeEqual } from "node:crypto";

export const randFloat = (): number =>
  randomBytes(6).readUIntBE(0, 6) / 281474976710656; // [0,1)
export const floor2 = (n: number): number => Math.floor(n * 100 + 1e-9) / 100;

export type RoundStatus = "won" | "lost" | "push";
export const roundStatus = (payout: number, bet: number): RoundStatus =>
  payout > bet ? "won" : bet > 0 && Math.abs(payout - bet) < 1e-9 ? "push" : "lost";

export interface RoundProof {
  algorithm: "hmac-sha256";
  roundId: string;
  seedHash: string;
  seed: string;
  hmac: string;
  rtpUsed: number;
}

export function createRoundSeed(): { seed: string; seedHash: string } {
  const seed = randomBytes(16).toString("hex");
  const seedHash = createHash("sha256").update(seed).digest("hex");
  return { seed, seedHash };
}

export function signRoundProof(
  seed: string,
  roundId: string,
  game: string,
  outcome: unknown,
  rtpUsed: number,
): RoundProof {
  const seedHash = createHash("sha256").update(seed).digest("hex");
  const hmac = createHmac("sha256", seed)
    .update(`${roundId}:${game}:${JSON.stringify(outcome)}`)
    .digest("hex");
  return { algorithm: "hmac-sha256", roundId, seedHash, seed, hmac, rtpUsed };
}

export function verifyRoundProof(proof: RoundProof, game: string, outcome: unknown): boolean {
  if (!proof?.seed || !proof?.seedHash || !proof?.hmac) return false;
  const expectedHash = createHash("sha256").update(proof.seed).digest("hex");
  const expectedHmac = createHmac("sha256", proof.seed)
    .update(`${proof.roundId}:${game}:${JSON.stringify(outcome)}`)
    .digest("hex");
  const a = Buffer.from(expectedHash);
  const b = Buffer.from(proof.seedHash);
  const c = Buffer.from(expectedHmac);
  const d = Buffer.from(proof.hmac);
  return a.length === b.length && c.length === d.length && timingSafeEqual(a, b) && timingSafeEqual(c, d);
}

type Item = { m: number; p: number };
const evOf = (items: Item[]) => items.reduce((s, i) => s + i.m * i.p, 0);
// Scales a payout table so its expected return equals the configured RTP.
const scaleTable = (base: Item[], rtp: number): Item[] => {
  const k = rtp / 100 / evOf(base);
  return base.map((i) => ({ m: floor2(i.m * k), p: i.p }));
};

// ---------- Dice: TWO DICE ----------
// Two independent server rolls (1-6 each). For each die the player picks Odd, Even or one exact face; both picks must hit.
// Odd/Even covers 3 of 6 faces, an exact face covers 1 of 6, so P(win) = ways / 36:
//   Odd/Even + Odd/Even = 9/36 (1 in 4)   Odd/Even + exact = 3/36 (1 in 12)   exact + exact = 1/36
// Payout multiplier = RTP / P(win), floored to cents. Integer maths on "ways" keeps it exact.
export type DieFace = 1 | 2 | 3 | 4 | 5 | 6;
export type DicePick = "odd" | "even" | DieFace;
export interface TwoDiceSelection { pick1: DicePick; pick2: DicePick }
export const isDicePick = (p: unknown): p is DicePick =>
  p === "odd" || p === "even" || (typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 6);
export const dicePickFaces = (p: DicePick): number => (p === "odd" || p === "even" ? 3 : 1);
export const dicePickHits = (p: DicePick, face: number): boolean =>
  p === "odd" ? face % 2 === 1 : p === "even" ? face % 2 === 0 : p === face;
export const twoDiceWays = (sel: TwoDiceSelection): number => dicePickFaces(sel.pick1) * dicePickFaces(sel.pick2);
export const twoDiceMultiplier = (rtp: number, ways: number): number => floor2((rtp * 36) / ways / 100);

export function twoDice(rtp: number, sel: TwoDiceSelection) {
  if (!isDicePick(sel?.pick1) || !isDicePick(sel?.pick2)) throw new Error("bad dice pick");
  const die1 = randomInt(1, 7);
  const die2 = randomInt(1, 7);
  const ways = twoDiceWays(sel);
  const win = dicePickHits(sel.pick1, die1) && dicePickHits(sel.pick2, die2);
  return {
    multiplier: win ? twoDiceMultiplier(rtp, ways) : 0,
    detail: {
      mode: "two-dice",
      die1,
      die2,
      total: die1 + die2,
      pick1: sel.pick1,
      pick2: sel.pick2,
      win,
      ways,
      chance: Math.round((ways / 36) * 10000) / 100,
    },
  };
}

// Old 0.00-99.99 roll with a chosen win chance. Kept only so a web build deployed before the two-dice release keeps
// working, and so old rounds stay understandable. The multiplier maths lives in one place for play and for the quote.
const diceWinP = (target: number, over: boolean): number => (over ? (10000 - target) / 10000 : target / 10000);
export const diceMultiplier = (rtp: number, target: number, over: boolean): number =>
  floor2(rtp / 100 / diceWinP(target, over));

// Entry point used by playInstant (play.ts stays unchanged): a selection object in `target` plays the two-dice game,
// a number plays the old roll.
export function dice(rtp: number, target: number | TwoDiceSelection, over = false) {
  if (typeof target === "object" && target !== null) return twoDice(rtp, target);
  if (!Number.isInteger(target) || target < 200 || target > 9800) throw new Error("bad target");
  const roll = randomInt(0, 10000);
  const win = over ? roll >= target : roll < target;
  const p = diceWinP(target, over);
  return {
    multiplier: win ? diceMultiplier(rtp, target, over) : 0,
    detail: { roll: roll / 100, target: target / 100, over, win, chance: p * 100 },
  };
}

// ---------- Coin flip ----------
export function coinflip(rtp: number, pick: "heads" | "tails") {
  const result = randomInt(0, 2) === 0 ? "heads" : "tails";
  const win = result === pick;
  return { multiplier: win ? floor2(rtp / 100 / 0.5) : 0, detail: { result, pick, win } };
}

// ---------- Wheel of fortune ----------
const WHEEL: Item[] = [
  { m: 0, p: 0.30 }, { m: 0.5, p: 0.25 }, { m: 1, p: 0.20 }, { m: 2, p: 0.15 },
  { m: 3, p: 0.07 }, { m: 5, p: 0.025 }, { m: 10, p: 0.005 },
];
export function wheelTable(rtp: number) { return scaleTable(WHEEL, rtp); }
export function wheel(rtp: number) {
  const t = wheelTable(rtp);
  let u = randFloat(), acc = 0, idx = t.length - 1;
  for (let i = 0; i < t.length; i++) { acc += t[i].p; if (u < acc) { idx = i; break; } }
  return { multiplier: t[idx].m, detail: { segment: idx, segments: t.map((x) => x.m) } };
}

// ---------- Plinko: ball goes left/right at every peg row ----------
// Without options the original 10-row board is played (unchanged). With { rows, risk } the board has 8, 12 or 16 rows and the
// payout row comes from PLINKO_SHAPES (same numbers as resolvers/plinko.ts), scaled so the expected return equals the configured RTP.
const PLINKO_SHAPE = [10, 3, 1.5, 1, 0.6, 0.4, 0.6, 1, 1.5, 3, 10];
const choose = (n: number, k: number) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; };
export function plinkoTable(rtp: number) {
  return scaleTable(PLINKO_SHAPE.map((m, k) => ({ m, p: choose(10, k) / 1024 })), rtp);
}

export const PLINKO_ROWS = [8, 12, 16] as const;
export const PLINKO_RISKS = ["low", "med", "high"] as const;
export type PlinkoRows = (typeof PLINKO_ROWS)[number];
export type PlinkoRisk = (typeof PLINKO_RISKS)[number];
export interface PlinkoOpts { rows: PlinkoRows; risk: PlinkoRisk }

/** Bin multipliers in hundredths (index = bin, symmetric). Binomial odds, 97.8-98.0% return before scaling. */
export const PLINKO_SHAPES: Record<string, number[]> = {
  "8_low": [493, 285, 146, 70, 50, 70, 146, 285, 493],
  "8_med": [1030, 451, 154, 45, 30, 45, 154, 451, 1030],
  "8_high": [2227, 624, 117, 24, 20, 24, 117, 624, 2227],
  "12_low": [739, 511, 332, 199, 111, 63, 50, 63, 111, 199, 332, 511, 739],
  "12_med": [1845, 1080, 568, 256, 97, 38, 30, 38, 97, 256, 568, 1080, 1845],
  "12_high": [5302, 2345, 871, 253, 57, 21, 20, 21, 57, 253, 871, 2345, 5302],
  "16_low": [1000, 758, 554, 387, 256, 159, 94, 59, 50, 59, 94, 159, 256, 387, 554, 758, 1000],
  "16_med": [2817, 1897, 1205, 710, 378, 176, 73, 35, 30, 35, 73, 176, 378, 710, 1205, 1897, 2817],
  "16_high": [9908, 5441, 2729, 1212, 456, 139, 39, 20, 20, 20, 39, 139, 456, 1212, 2729, 5441, 9908],
};
export const isPlinkoRows = (n: unknown): n is PlinkoRows => (PLINKO_ROWS as readonly unknown[]).includes(n);
export const isPlinkoRisk = (r: unknown): r is PlinkoRisk => (PLINKO_RISKS as readonly unknown[]).includes(r);

export function plinkoTableFor(rtp: number, rows: PlinkoRows, risk: PlinkoRisk) {
  const shape = PLINKO_SHAPES[`${rows}_${risk}`];
  if (!shape) throw new RangeError("bad plinko rows/risk");
  return scaleTable(shape.map((m, k) => ({ m: m / 100, p: choose(rows, k) / 2 ** rows })), rtp);
}

export function plinko(rtp: number, opts?: PlinkoOpts) {
  const rows = opts ? opts.rows : 10;
  const t = opts ? plinkoTableFor(rtp, opts.rows, opts.risk) : plinkoTable(rtp);
  const path: number[] = [];
  for (let i = 0; i < rows; i++) path.push(randomInt(0, 2));
  const slot = path.reduce((a, b) => a + b, 0);
  return {
    multiplier: t[slot].m,
    detail: { path, slot, slots: t.map((x) => x.m), ...(opts ? { rows: opts.rows, risk: opts.risk } : {}) },
  };
}

// ---------- Crash: multiplier grows until it crashes ----------
export const CRASH_GROWTH = 0.12; // per second
export function crashPoint(rtp: number): number {
  const u = randFloat();
  return Math.min(100000, Math.max(1, floor2(rtp / 100 / (1 - u))));
}
export const crashMultAt = (seconds: number): number =>
  Math.max(1, floor2(Math.exp(CRASH_GROWTH * seconds)));

// ---------- Mines: 25 tiles, player picks safe tiles ----------
export const MINES_TILES = 25;
export function minesSurviveProb(m: number, k: number): number {
  let p = 1;
  for (let i = 0; i < k; i++) p *= (MINES_TILES - m - i) / (MINES_TILES - i);
  return p;
}
export const minesMultiplier = (rtp: number, m: number, k: number): number =>
  floor2(rtp / 100 / minesSurviveProb(m, k));
/** Payout multiplier after k safe picks, for k = 1 .. 25 - m (index k - 1). Read-only preview for the UI; the round itself pays minesMultiplier(). */
export function minesCurve(rtp: number, m: number): number[] {
  const out: number[] = [];
  for (let k = 1; k <= MINES_TILES - m; k++) out.push(minesMultiplier(rtp, m, k));
  return out;
}
export function placeMines(m: number): number[] {
  const t = Array.from({ length: MINES_TILES }, (_, i) => i);
  for (let i = MINES_TILES - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [t[i], t[j]] = [t[j], t[i]];
  }
  return t.slice(0, m);
}

// ---------- Multi Hot 5: 3x3 grid, 5 paylines, bottom multiplier bar (1x-5x) ----------
// Symbols: lemon (stake back), cherry, plum, bell, grapes, BAR and the lucky 777 ("seven").
export const MULTI_HOT_SYMBOLS = ["lemon", "cherry", "plum", "bell", "grapes", "bar", "seven"] as const;
export type MultiHotSymbol = (typeof MULTI_HOT_SYMBOLS)[number];

export const MULTI_HOT_LINES: readonly [number, number, number][] = [
  [0, 1, 2], // top row
  [3, 4, 5], // middle row
  [6, 7, 8], // bottom row
  [0, 4, 8], // diagonal TL-BR
  [6, 4, 2], // diagonal BL-TR
];

const MH_REEL: ReadonlyArray<{ s: MultiHotSymbol; w: number; base: number; fixedPush?: boolean }> = [
  { s: "lemon", w: 28, base: 1.0, fixedPush: true }, // 1.00x base break-even push on single line
  { s: "cherry", w: 24, base: 2.5 },
  { s: "plum", w: 20, base: 4.0 },
  { s: "bell", w: 14, base: 7.5 },
  { s: "grapes", w: 9, base: 15.0 },
  { s: "bar", w: 3, base: 40.0 },
  { s: "seven", w: 2, base: 75.0 },
];
const MH_TOTAL_WEIGHT = MH_REEL.reduce((a, r) => a + r.w, 0); // 100

/** The bottom multiplier bar. One value is rolled for every spin (independent of the reels) and multiplies line wins only. */
export const MULTI_HOT_BAR: ReadonlyArray<{ m: number; w: number }> = [
  { m: 1, w: 76 }, { m: 2, w: 14 }, { m: 3, w: 6 }, { m: 4, w: 3 }, { m: 5, w: 1 },
];
const MH_BAR_TOTAL = MULTI_HOT_BAR.reduce((a, r) => a + r.w, 0); // 100
/** Expected value of the bar: E[m] = 1.39. The paytable is scaled so that RTP stays exact with this boost included. */
export const MULTI_HOT_BAR_EV = MULTI_HOT_BAR.reduce((a, r) => a + r.m * r.w, 0) / MH_BAR_TOTAL;
const MH_LEMON_EV = 5 * Math.pow(28 / MH_TOTAL_WEIGHT, 3) * 1.0 * MULTI_HOT_BAR_EV;
const MH_OTHER_BASE_EV = MH_REEL.filter((r) => !r.fixedPush)
  .reduce((s, r) => s + 5 * Math.pow(r.w / MH_TOTAL_WEIGHT, 3) * r.base, 0);

export function multiHotTable(rtp: number): Record<MultiHotSymbol, number> {
  const k = Math.max(0, (rtp / 100 - MH_LEMON_EV) / (MULTI_HOT_BAR_EV * MH_OTHER_BASE_EV));
  const out = {} as Record<MultiHotSymbol, number>;
  for (const item of MH_REEL) {
    out[item.s] = item.fixedPush ? 1.0 : floor2(item.base * k);
  }
  return out;
}

/** Exact expected return (as a fraction of the stake) of the paytable for a given rtp setting, before cent rounding of line wins. */
export function multiHotExpectedReturn(table: Record<MultiHotSymbol, number>): number {
  return MH_REEL.reduce((s, r) => s + 5 * Math.pow(r.w / MH_TOTAL_WEIGHT, 3) * table[r.s], 0) * MULTI_HOT_BAR_EV;
}

function drawMultiHotSymbol(): MultiHotSymbol {
  let roll = randomInt(0, MH_TOTAL_WEIGHT);
  for (const item of MH_REEL) {
    if (roll < item.w) return item.s;
    roll -= item.w;
  }
  return "lemon";
}

function drawMultiHotBar(): number {
  let roll = randomInt(0, MH_BAR_TOTAL);
  for (const item of MULTI_HOT_BAR) {
    if (roll < item.w) return item.m;
    roll -= item.w;
  }
  return 1;
}

export function multiHot5(rtp: number) {
  const table = multiHotTable(rtp);
  const flat: MultiHotSymbol[] = Array.from({ length: 9 }, drawMultiHotSymbol);
  const grid: MultiHotSymbol[][] = [flat.slice(0, 3), flat.slice(3, 6), flat.slice(6, 9)];
  const multiplierRoll = drawMultiHotBar();                  // 1..5, shown on the bar every spin
  const hotMultiplier = multiplierRoll;                      // applied to every winning line of this spin

  const lines: Array<{
    lineIndex: number;
    cells: [number, number, number];
    symbol: MultiHotSymbol;
    baseMultiplier: number;
    payoutMultiplier: number;
  }> = [];

  let totalMult = 0;
  MULTI_HOT_LINES.forEach((cells, lineIndex) => {
    const sym = flat[cells[0]];
    if (flat[cells[1]] === sym && flat[cells[2]] === sym) {
      const baseMultiplier = table[sym];
      const payoutMultiplier = floor2(baseMultiplier * hotMultiplier);
      totalMult = floor2(totalMult + payoutMultiplier);
      lines.push({ lineIndex, cells: [...cells] as [number, number, number], symbol: sym, baseMultiplier, payoutMultiplier });
    }
  });

  const won = lines.length > 0;
  return {
    multiplier: totalMult,
    detail: {
      ver: 2,
      grid,
      lines,
      multiplierRoll,                                        // what the bar landed on (also on losing spins)
      multiHot: won && multiplierRoll > 1,                   // the bar boosted an actual win
      hotMultiplier: won ? multiplierRoll : 1,               // factor really applied to the payout
      paytable: table,
    },
  };
}

// ---------- Foxy Hot 20: 5 reels x 3 rows, 20 fixed paylines, the fox is WILD ----------
// Every one of the 15 cells is drawn on the server with crypto randomInt. A line pays left to right from reel 1 (3, 4 or 5 in a row).
// WILD (the fox) replaces every fruit / bell / 7 and also pays by itself. Each line bets stake / 20.
export const FOXY_SYMBOLS = ["wild", "seven", "bell", "melon", "grapes", "plum", "orange", "lemon", "cherry"] as const;
export type FoxySymbol = (typeof FOXY_SYMBOLS)[number];
export const FOXY_REELS = 5;
export const FOXY_ROWS = 3;

/** Weight of each symbol on every cell (total 100). */
const FOXY_WEIGHT: Record<FoxySymbol, number> = { wild: 4, seven: 4, bell: 7, melon: 9, grapes: 11, plum: 14, orange: 16, lemon: 17, cherry: 18 };
const FOXY_TOTAL = 100;

/** The 20 paylines: the row (0 = top, 1 = middle, 2 = bottom) read on reels 1 to 5. */
export const FOXY_LINES: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 0, 0], [2, 2, 1, 2, 2], [1, 2, 2, 2, 1], [1, 0, 0, 0, 1], [1, 2, 1, 0, 1],
  [1, 0, 1, 2, 1], [0, 1, 1, 1, 0], [2, 1, 1, 1, 2], [0, 1, 0, 1, 0], [2, 1, 2, 1, 2],
  [1, 1, 0, 1, 1], [1, 1, 2, 1, 1], [0, 0, 2, 0, 0], [2, 2, 0, 2, 2], [0, 2, 2, 2, 0],
];

/** Pay for 3 / 4 / 5 in a row as a multiple of the LINE bet, before the RTP scaling below (the scaling is about 1.0 at 85%). */
const FOXY_BASE: Record<FoxySymbol, readonly [number, number, number]> = {
  wild: [120, 480, 2400],
  seven: [72, 300, 1200],
  bell: [48, 144, 480],
  melon: [30, 96, 300],
  grapes: [22, 72, 240],
  plum: [14, 48, 144],
  orange: [12, 36, 108],
  lemon: [7, 24, 72],
  cherry: [6, 18, 54],
};
export type FoxyTable = Record<FoxySymbol, [number, number, number]>;

export interface FoxyLineWin { symbol: FoxySymbol; count: number; wilds: number; lineMultiplier: number }

/** What one payline pays (x line bet), or null. Wild substitutes for the first fruit it meets; a run of wilds also pays as wild; the better one counts. */
export function foxyLineWin(syms: readonly FoxySymbol[], table: Record<FoxySymbol, readonly number[]>): FoxyLineWin | null {
  let lead = 0;
  while (lead < syms.length && syms[lead] === "wild") lead++;
  let best: FoxyLineWin | null = null;
  if (lead >= 3) best = { symbol: "wild", count: lead, wilds: lead, lineMultiplier: table.wild[lead - 3] };
  if (lead < syms.length) {
    const base = syms[lead];
    let n = lead;
    while (n < syms.length && (syms[n] === base || syms[n] === "wild")) n++;
    if (n >= 3) {
      const m = table[base][n - 3];
      if (!best || m > best.lineMultiplier) {
        best = { symbol: base, count: n, wilds: syms.slice(0, n).filter((s) => s === "wild").length, lineMultiplier: m };
      }
    }
  }
  return best;
}

/** Exact expected return (fraction of the stake) of a paytable: all 9^5 line outcomes weighted by their chance. Every line has the same odds. */
export function foxyHotExpectedReturn(table: Record<FoxySymbol, readonly number[]>): number {
  const n = FOXY_SYMBOLS.length;
  const total = Math.pow(n, FOXY_REELS);
  let ev = 0;
  for (let i = 0; i < total; i++) {
    let x = i, p = 1;
    const syms: FoxySymbol[] = [];
    for (let k = 0; k < FOXY_REELS; k++) {
      const d = x % n;
      x = (x - d) / n;
      syms.push(FOXY_SYMBOLS[d]);
      p *= FOXY_WEIGHT[FOXY_SYMBOLS[d]] / FOXY_TOTAL;
    }
    const w = foxyLineWin(syms, table);
    if (w) ev += p * w.lineMultiplier;
  }
  return ev;
}

let foxyUnitEv = 0;
const foxyTables = new Map<number, FoxyTable>();

/** The paytable for an RTP setting: the base pays scaled so the exact expected return lands just under rtp% (cent rounding never pays more). */
export function foxyHotTable(rtp: number): FoxyTable {
  const hit = foxyTables.get(rtp);
  if (hit) return hit;
  if (!foxyUnitEv) foxyUnitEv = foxyHotExpectedReturn(FOXY_BASE);
  const k = Math.max(0, rtp / 100 / foxyUnitEv);
  const out = {} as FoxyTable;
  for (const s of FOXY_SYMBOLS) out[s] = [floor2(FOXY_BASE[s][0] * k), floor2(FOXY_BASE[s][1] * k), floor2(FOXY_BASE[s][2] * k)];
  foxyTables.set(rtp, out);
  return out;
}

function drawFoxySymbol(): FoxySymbol {
  let roll = randomInt(0, FOXY_TOTAL);
  for (const s of FOXY_SYMBOLS) {
    if (roll < FOXY_WEIGHT[s]) return s;
    roll -= FOXY_WEIGHT[s];
  }
  return "cherry";
}

export function foxyHot20(rtp: number) {
  const table = foxyHotTable(rtp);
  const grid: FoxySymbol[][] = Array.from({ length: FOXY_ROWS }, () => Array.from({ length: FOXY_REELS }, drawFoxySymbol)); // grid[row][reel]
  const lines: Array<{ lineIndex: number; rows: number[]; symbol: FoxySymbol; count: number; wilds: number; lineMultiplier: number }> = [];
  let total = 0;
  FOXY_LINES.forEach((rows, lineIndex) => {
    const w = foxyLineWin(rows.map((r, reel) => grid[r][reel]), table);
    if (!w) return;
    lines.push({ lineIndex, rows: [...rows], symbol: w.symbol, count: w.count, wilds: w.wilds, lineMultiplier: w.lineMultiplier });
    total += w.lineMultiplier;
  });
  return {
    multiplier: floor2(total / FOXY_LINES.length), // each line bets stake / 20
    detail: {
      ver: 1,
      grid,
      lines,
      wildWin: lines.some((l) => l.wilds > 0), // the fox helped complete a win
      paytable: table,
    },
  };
}
