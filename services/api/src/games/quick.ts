// Pure game math + fairness for the quick games: Keno, Tower, Stairs and Scratch. No database access here.
//
// Fairness model (identical to the arcade games in arcade.ts):
//   * The server creates a random round seed. Its SHA-256 (seedHash) is the commitment. Instant rounds (Keno, Scratch)
//     show it together with the result; climbing rounds (Tower, Stairs) show it as soon as the round opens.
//   * Every random value is DERIVED from that seed: createRng(seed, roundId, nonce) = HMAC-SHA256 stream (fair.ts).
//       Keno    nonce 0            shuffle of 1..40, the first 10 numbers are drawn
//       Scratch nonce 0 / 1        prize tier / card layout
//       Tower   nonce = row index  shuffle of the tiles of that row, the first `bombs` tiles are bust tiles
//       Stairs  nonce = step index one integer draw per step
//     Once the seed is revealed anyone can recompute the whole outcome. No client value ever influences a draw.
//   * The proof is HMAC-SHA256(seed, `${roundId}:${game}:${canonicalJSON(outcome)}`), same as arcade.ts.
//   * Every table is RTP-calibrated: the expected return equals the configured RTP (floor to cents only).
import { createRng } from "./fair.js";
import { floor2, signRoundProof, verifyRoundProof, type RoundProof } from "./engine.js";
import { canonical } from "./arcade.js";

export const QUICK_GAMES = ["keno", "tower", "stairs", "scratch"] as const;
export type QuickGame = (typeof QUICK_GAMES)[number];
export const isQuickGame = (g: string): g is QuickGame => (QUICK_GAMES as readonly string[]).includes(g);

export const CLIMB_GAMES = ["tower", "stairs"] as const;
export type ClimbGame = (typeof CLIMB_GAMES)[number];
export const isClimbGame = (g: string): g is ClimbGame => (CLIMB_GAMES as readonly string[]).includes(g);

export const signQuickProof = (seed: string, roundId: string, game: QuickGame, outcome: unknown, rtp: number): RoundProof =>
  signRoundProof(seed, roundId, game, canonical(outcome), rtp);
export const verifyQuickProof = (proof: RoundProof, game: QuickGame, outcome: unknown): boolean =>
  verifyRoundProof(proof, game, canonical(outcome));

const same = (a: unknown, b: unknown): boolean => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const percent = (p: number): number => Math.floor(p * 1e6) / 1e4; // probability -> percent, 4 decimals, floored
const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

// =====================================================================================================================
// Keno: 40 numbers, the player picks 1-10, the server draws 10. Payout depends on the number of matches.
// P(m matches | k picks) = C(k,m) * C(40-k,10-m) / C(40,10)  (hypergeometric).
// A table is built per (picks, risk): tiers from `from` matches upwards pay weight P(m)^-alpha, the weights are scaled
// so that sum(P(m) * multiplier(m)) = RTP, and tiers are capped (the spare RTP goes to the other tiers).
// Low risk pays often with small prizes, high risk pays rarely with big ones. With 1 pick there is one paying tier
// only, so all risks are identical there.
// =====================================================================================================================
export const KENO_POOL = 40;
export const KENO_DRAWS = 10;
export const KENO_MAX_PICKS = 10;
export const KENO_RISKS = ["low", "medium", "high"] as const;
export type KenoRisk = (typeof KENO_RISKS)[number];
export const isKenoRisk = (r: unknown): r is KenoRisk => (KENO_RISKS as readonly unknown[]).includes(r);

// `cap` is the largest multiplier (all k picks hit). Each tier below it is capped at cap / ratio^(k - m), so the table
// keeps growing with every extra match instead of going flat at the top.
const KENO_PROFILE: Record<KenoRisk, { from: (k: number) => number; alpha: number; cap: number; ratio: number }> = {
  low: { from: (k) => Math.max(1, Math.ceil(k * 0.25)), alpha: 0.45, cap: 500, ratio: 2.5 },
  medium: { from: (k) => Math.max(1, Math.ceil(k * 0.4)), alpha: 0.8, cap: 1000, ratio: 2.5 },
  high: { from: (k) => Math.max(1, Math.ceil(k * 0.6)), alpha: 1.1, cap: 5000, ratio: 2 },
};

// floor2 loses up to one cent per tier. Tops the table up cent by cent (likely tiers first, at most 3 cents each, rare tiers
// untouched) without ever exceeding the target RTP, so the real return stays within a few hundredths of a percent.
function topUp(mult: number[], p: number[], target: number): number[] {
  const out = [...mult];
  let ev = out.reduce((s, x, i) => s + x * p[i]!, 0);
  const order = out.map((_, i) => i).filter((i) => out[i]! > 0 && p[i]! >= 0.001).sort((a, b) => p[b]! - p[a]!);
  for (const i of order) {
    for (let c = 0; c < 3 && ev + p[i]! * 0.01 <= target + 1e-12; c++) {
      out[i] = Math.round((out[i]! + 0.01) * 100) / 100;
      ev += p[i]! * 0.01;
    }
  }
  return out;
}

export const isKenoPicks = (p: unknown): p is number[] =>
  Array.isArray(p) &&
  p.length >= 1 &&
  p.length <= KENO_MAX_PICKS &&
  p.every((n) => Number.isInteger(n) && n >= 1 && n <= KENO_POOL) &&
  new Set(p).size === p.length;

// P(m matches) for m = 0..k
export function kenoChances(k: number): number[] {
  const total = choose(KENO_POOL, KENO_DRAWS);
  return Array.from({ length: k + 1 }, (_, m) => (choose(k, m) * choose(KENO_POOL - k, KENO_DRAWS - m)) / total);
}

// Multiplier for m matches, m = 0..k
export function kenoTable(rtp: number, k: number, risk: KenoRisk): number[] {
  if (!Number.isInteger(k) || k < 1 || k > KENO_MAX_PICKS) throw new RangeError("picks must be 1 - 10");
  const prof = KENO_PROFILE[risk];
  const p = kenoChances(k);
  const from = Math.min(prof.from(k), k);
  const target = rtp / 100;
  const raw = p.map((q, m) => (m >= from && q > 0 ? q ** -prof.alpha : 0));

  // Water-filling: scale the free tiers to the RTP left over after the capped tiers. If every tier ends up capped
  // (a very high RTP setting), the caps are doubled until the RTP is reachable.
  for (let mul = 1; mul <= 1024; mul *= 2) {
    const capOf = (m: number) => (prof.cap * mul) / prof.ratio ** (k - m);
    const clipped = new Set<number>();
    let scale = 0;
    let reached = false;
    for (let pass = 0; pass <= k + 1; pass++) {
      let free = 0;
      let fixed = 0;
      raw.forEach((w, m) => {
        if (w === 0) return;
        if (clipped.has(m)) fixed += p[m]! * capOf(m);
        else free += p[m]! * w;
      });
      if (free <= 0) break;
      reached = true;
      scale = Math.max(0, target - fixed) / free;
      let again = false;
      raw.forEach((w, m) => {
        if (w > 0 && !clipped.has(m) && w * scale > capOf(m)) { clipped.add(m); again = true; }
      });
      if (!again) break;
    }
    if (!reached) continue;
    const table = raw.map((w, m) => (w === 0 ? 0 : clipped.has(m) ? floor2(capOf(m)) : floor2(w * scale)));
    if (table.reduce((s, x, i) => s + x * p[i]!, 0) < target - 0.015) continue; // every tier hit its cap: raise the caps
    return topUp(table, p, target);
  }
  throw new RangeError("keno table is not reachable");
}

export function kenoDraw(seed: string, roundId: string): number[] {
  const pool = Array.from({ length: KENO_POOL }, (_, i) => i + 1);
  createRng(seed, roundId, 0).shuffle(pool);
  return pool.slice(0, KENO_DRAWS);
}

export function keno(rtp: number, picks: number[], risk: KenoRisk, seed: string, roundId: string) {
  if (!isKenoPicks(picks) || !isKenoRisk(risk)) throw new RangeError("bad keno picks or risk");
  const sorted = [...picks].sort((a, b) => a - b);
  const drawn = kenoDraw(seed, roundId);
  const set = new Set(drawn);
  const hits = sorted.filter((n) => set.has(n));
  const multiplier = kenoTable(rtp, sorted.length, risk)[hits.length]!;
  return { multiplier, detail: { picks: sorted, risk, drawn, hits, matches: hits.length, multiplier } };
}

// Read-only odds for the Keno screen: one table per number of picks.
export function kenoOdds(rtp: number, risk: KenoRisk) {
  const tables: Record<string, { multipliers: number[]; chances: number[] }> = {};
  for (let k = 1; k <= KENO_MAX_PICKS; k++) {
    tables[String(k)] = { multipliers: kenoTable(rtp, k, risk), chances: kenoChances(k).map(percent) };
  }
  return { risk, pool: KENO_POOL, draws: KENO_DRAWS, maxPicks: KENO_MAX_PICKS, tables };
}

// =====================================================================================================================
// Scratch: a 3x3 (match 3) or 4x4 (match 4) card. The prize tier is drawn first (RTP-calibrated table, like the wheel),
// then the card is laid out from the seed: the winning symbol appears exactly `need` times, every other symbol at most
// need-1 times, so the card shows exactly the result that was drawn. 8 symbols, symbol i pays SCRATCH_PRIZES[i].
// =====================================================================================================================
export const SCRATCH_SIZES = [3, 4] as const;
export type ScratchSize = (typeof SCRATCH_SIZES)[number];
export const isScratchSize = (s: unknown): s is ScratchSize => (SCRATCH_SIZES as readonly unknown[]).includes(s);
export const scratchNeed = (size: ScratchSize): number => (size === 3 ? 3 : 4);

const SCRATCH_BASE: { m: number; p: number }[] = [
  { m: 1.5, p: 0.16 }, { m: 2, p: 0.09 }, { m: 3, p: 0.05 }, { m: 5, p: 0.025 },
  { m: 10, p: 0.01 }, { m: 25, p: 0.003 }, { m: 100, p: 0.0008 }, { m: 1000, p: 0.0001 },
];
export const SCRATCH_SYMBOLS = SCRATCH_BASE.length;

// Multiplier of every symbol, scaled so that sum(p * multiplier) = RTP.
export function scratchPrizes(rtp: number): number[] {
  const ev = SCRATCH_BASE.reduce((s, x) => s + x.m * x.p, 0);
  const k = rtp / 100 / ev;
  return topUp(SCRATCH_BASE.map((x) => floor2(x.m * k)), SCRATCH_BASE.map((x) => x.p), rtp / 100);
}
// Chance (percent) that a card shows each symbol as its winning symbol.
export const scratchChances = (): number[] => SCRATCH_BASE.map((x) => percent(x.p));

export function scratch(rtp: number, size: ScratchSize, seed: string, roundId: string) {
  if (!isScratchSize(size)) throw new RangeError("size must be 3 or 4");
  const prizes = scratchPrizes(rtp);
  const need = scratchNeed(size);
  const cells = size * size;

  const u = createRng(seed, roundId, 0).next();
  let win = -1;
  let acc = 0;
  for (let i = 0; i < SCRATCH_BASE.length; i++) {
    acc += SCRATCH_BASE[i]!.p;
    if (u < acc) { win = i; break; }
  }

  const rng = createRng(seed, roundId, 1);
  const decoys = (exclude: number): number[] => {
    const pool: number[] = [];
    for (let s = 0; s < SCRATCH_SYMBOLS; s++) if (s !== exclude) for (let c = 0; c < need - 1; c++) pool.push(s);
    return rng.shuffle(pool);
  };

  let grid: number[];
  let winCells: number[] = [];
  if (win >= 0) {
    const idx = rng.shuffle(Array.from({ length: cells }, (_, i) => i));
    winCells = idx.slice(0, need).sort((a, b) => a - b);
    const fill = decoys(win);
    grid = new Array<number>(cells);
    for (const i of winCells) grid[i] = win;
    let d = 0;
    for (let i = 0; i < cells; i++) if (grid[i] === undefined) grid[i] = fill[d++]!;
  } else {
    grid = decoys(-1).slice(0, cells);
  }
  const multiplier = win >= 0 ? prizes[win]! : 0;
  return { multiplier, detail: { size, need, grid, prizes, winSymbol: win >= 0 ? win : null, winCells, multiplier } };
}

export const scratchOdds = (rtp: number) => ({
  sizes: [...SCRATCH_SIZES],
  need: { "3": scratchNeed(3), "4": scratchNeed(4) },
  symbols: SCRATCH_SYMBOLS,
  prizes: scratchPrizes(rtp),
  chances: scratchChances(),
});

// =====================================================================================================================
// Climbing games (Tower and Stairs). Both are multi-step rounds: start -> pick / step ... -> cash out or bust.
// Cumulative multiplier after n safe steps = RTP / (p1 * ... * pn), the house edge is applied once (exactly as in Mines),
// so for ANY stopping strategy the expected return equals the configured RTP.
// =====================================================================================================================
export type ClimbEnd = "bust" | "cashout" | "top" | "cap" | "expired";

export interface ClimbState {
  seed: string;
  seedHash: string;
  mode: string;          // Tower difficulty or Stairs risk
  wins: number;          // safe rows / steps so far
  picks: number[];       // Tower: tile chosen on every row (the bust tile is appended when the round is lost)
  last?: { key: string; payload: unknown };  // result of the latest keyed action (idempotent retries)
}

// ---------- Tower ----------
export const TOWER_ROWS = 8;
export const TOWER_DIFFICULTIES = ["easy", "medium", "hard", "expert"] as const;
export type TowerDifficulty = (typeof TOWER_DIFFICULTIES)[number];
export const isTowerDifficulty = (d: unknown): d is TowerDifficulty => (TOWER_DIFFICULTIES as readonly unknown[]).includes(d);
export const TOWER_CFG: Record<TowerDifficulty, { cols: number; bombs: number }> = {
  easy: { cols: 4, bombs: 1 },    // 75% per row
  medium: { cols: 3, bombs: 1 },  // 66.67%
  hard: { cols: 2, bombs: 1 },    // 50%
  expert: { cols: 3, bombs: 2 },  // 33.33%
};
export const towerChance = (d: TowerDifficulty): number => {
  const { cols, bombs } = TOWER_CFG[d];
  return percent((cols - bombs) / cols);
};
export function towerMultiplier(rtp: number, d: TowerDifficulty, wins: number): number {
  if (wins <= 0) return 0;
  const { cols, bombs } = TOWER_CFG[d];
  return floor2(((rtp / 100) * cols ** wins) / (cols - bombs) ** wins);
}
export function towerRowBusts(seed: string, roundId: string, row: number, d: TowerDifficulty): number[] {
  const { cols, bombs } = TOWER_CFG[d];
  const tiles = Array.from({ length: cols }, (_, i) => i);
  createRng(seed, roundId, row).shuffle(tiles);
  return tiles.slice(0, bombs).sort((a, b) => a - b);
}
export const towerLayout = (seed: string, roundId: string, d: TowerDifficulty): number[][] =>
  Array.from({ length: TOWER_ROWS }, (_, r) => towerRowBusts(seed, roundId, r, d));

// ---------- Stairs ----------
export const STAIRS_RISKS = ["low", "medium", "high"] as const;
export type StairsRisk = (typeof STAIRS_RISKS)[number];
export const isStairsRisk = (r: unknown): r is StairsRisk => (STAIRS_RISKS as readonly unknown[]).includes(r);
// A step is safe when the seed-derived integer in [0, den) is below num.
export const STAIRS_CFG: Record<StairsRisk, { num: number; den: number; steps: number }> = {
  low: { num: 9, den: 10, steps: 20 },    // 90% per step
  medium: { num: 3, den: 4, steps: 14 },  // 75%
  high: { num: 1, den: 2, steps: 10 },    // 50%
};
export const stairsChance = (r: StairsRisk): number => percent(STAIRS_CFG[r].num / STAIRS_CFG[r].den);
export function stairsMultiplier(rtp: number, r: StairsRisk, wins: number): number {
  if (wins <= 0) return 0;
  const { num, den } = STAIRS_CFG[r];
  return floor2(((rtp / 100) * den ** wins) / num ** wins);
}
export const stairsStepSafe = (seed: string, roundId: string, step: number, r: StairsRisk): boolean =>
  createRng(seed, roundId, step).int(STAIRS_CFG[r].den) < STAIRS_CFG[r].num;
export const stairsOutcomes = (seed: string, roundId: string, r: StairsRisk): boolean[] =>
  Array.from({ length: STAIRS_CFG[r].steps }, (_, i) => stairsStepSafe(seed, roundId, i, r));

// ---------- shared climbing helpers ----------
export const isClimbMode = (game: ClimbGame, mode: unknown): boolean =>
  game === "tower" ? isTowerDifficulty(mode) : isStairsRisk(mode);
export const climbMaxWins = (game: ClimbGame, mode: string): number =>
  game === "tower" ? TOWER_ROWS : STAIRS_CFG[mode as StairsRisk].steps;
export const climbMultiplier = (game: ClimbGame, rtp: number, mode: string, wins: number): number =>
  game === "tower" ? towerMultiplier(rtp, mode as TowerDifficulty, wins) : stairsMultiplier(rtp, mode as StairsRisk, wins);
export const climbChance = (game: ClimbGame, mode: string): number =>
  game === "tower" ? towerChance(mode as TowerDifficulty) : stairsChance(mode as StairsRisk);

// What the player may see while the round is open. Never contains the seed or any hidden row / step.
export function climbOpenView(p: { roundId: string; game: ClimbGame; bet: number; rtp: number; state: ClimbState; balance?: string | number }) {
  const { state: s, game } = p;
  const max = climbMaxWins(game, s.mode);
  const base = {
    roundId: p.roundId,
    game,
    status: "open",
    bet: p.bet,
    wins: s.wins,
    multiplier: climbMultiplier(game, p.rtp, s.mode, s.wins),
    next: s.wins < max ? climbMultiplier(game, p.rtp, s.mode, s.wins + 1) : 0,
    chance: climbChance(game, s.mode),
    canCashout: s.wins > 0,
    seedHash: s.seedHash,
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
  if (game === "tower") {
    const { cols, bombs } = TOWER_CFG[s.mode as TowerDifficulty];
    return { ...base, difficulty: s.mode, cols, bombs, rows: TOWER_ROWS, row: s.wins, picks: s.picks };
  }
  return { ...base, risk: s.mode, steps: STAIRS_CFG[s.mode as StairsRisk].steps };
}

// The full outcome of a finished round: this is what is signed and what verification recomputes.
export function climbOutcome(game: ClimbGame, seed: string, roundId: string, s: ClimbState, end: ClimbEnd) {
  if (game === "tower") {
    const d = s.mode as TowerDifficulty;
    const { cols, bombs } = TOWER_CFG[d];
    return { difficulty: d, cols, bombs, rows: TOWER_ROWS, layout: towerLayout(seed, roundId, d), picks: s.picks, wins: s.wins, end };
  }
  const r = s.mode as StairsRisk;
  const { num, den, steps } = STAIRS_CFG[r];
  return { risk: r, num, den, maxSteps: steps, outcomes: stairsOutcomes(seed, roundId, r), wins: s.wins, end };
}

export const climbPublicInfo = (rtp: number) => ({
  tower: {
    rows: TOWER_ROWS,
    difficulties: Object.fromEntries(
      TOWER_DIFFICULTIES.map((d) => [d, {
        cols: TOWER_CFG[d].cols,
        bombs: TOWER_CFG[d].bombs,
        chance: towerChance(d),
        multipliers: Array.from({ length: TOWER_ROWS }, (_, i) => towerMultiplier(rtp, d, i + 1)),
      }]),
    ),
  },
  stairs: {
    risks: Object.fromEntries(
      STAIRS_RISKS.map((r) => [r, {
        steps: STAIRS_CFG[r].steps,
        chance: stairsChance(r),
        multipliers: Array.from({ length: STAIRS_CFG[r].steps }, (_, i) => stairsMultiplier(rtp, r, i + 1)),
      }]),
    ),
  },
});

// =====================================================================================================================
// Verification: true = every random value in the outcome is what the revealed seed produces.
// =====================================================================================================================
export function recomputeQuick(game: QuickGame, seed: string, roundId: string, rtp: number, o: any): boolean {
  try {
    if (game === "keno") return same(keno(rtp, o.picks, o.risk, seed, roundId).detail, o);
    if (game === "scratch") return same(scratch(rtp, o.size, seed, roundId).detail, o);

    const wins: number = o.wins;
    if (!Number.isInteger(wins) || wins < 0) return false;
    if (!["bust", "cashout", "top", "cap", "expired"].includes(o.end)) return false;

    if (game === "tower") {
      if (!isTowerDifficulty(o.difficulty)) return false;
      const d: TowerDifficulty = o.difficulty;
      const { cols, bombs } = TOWER_CFG[d];
      if (o.cols !== cols || o.bombs !== bombs || o.rows !== TOWER_ROWS || wins > TOWER_ROWS) return false;
      const layout = towerLayout(seed, roundId, d);
      if (!same(layout, o.layout)) return false;
      const picks: number[] = o.picks;
      if (!Array.isArray(picks)) return false;
      for (let i = 0; i < wins; i++) {
        const t = picks[i];
        if (!Number.isInteger(t) || t! < 0 || t! >= cols || layout[i]!.includes(t!)) return false;
      }
      if (o.end === "bust") return wins < TOWER_ROWS && picks.length === wins + 1 && layout[wins]!.includes(picks[wins]!);
      if (picks.length !== wins) return false;
      return o.end === "top" ? wins === TOWER_ROWS : true;
    }

    // stairs
    if (!isStairsRisk(o.risk)) return false;
    const r: StairsRisk = o.risk;
    const { num, den, steps } = STAIRS_CFG[r];
    if (o.num !== num || o.den !== den || o.maxSteps !== steps || wins > steps) return false;
    const out = stairsOutcomes(seed, roundId, r);
    if (!same(out, o.outcomes)) return false;
    for (let i = 0; i < wins; i++) if (!out[i]) return false;
    if (o.end === "bust") return wins < steps && out[wins] === false;
    return o.end === "top" ? wins === steps : true;
  } catch {
    return false;
  }
}
