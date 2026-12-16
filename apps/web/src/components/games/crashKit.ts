// Pure helpers for the Crash screen: no DOM, no React, no imports, so plain node can unit-test them (test/crash-kit.test.ts).
// Nothing here decides money. The server owns the crash point, the clock and every payout; this only turns numbers into pixels,
// colours and labels.

export const MILESTONES = [2, 5, 10, 50, 100] as const;
export const MAX_MULT = 1_000_000;

export const clamp = (n: number, lo: number, hi: number): number => (n < lo ? lo : n > hi ? hi : n);
/** Round DOWN to cents, so a preview never promises more than the server pays (same rule as zxkit.floor2). */
export const floor2 = (n: number): number => Math.floor(n * 100 + 1e-9) / 100;

/** The multiplier after `secs` seconds. Same formula as the server (engine.crashMultAt): floor2(e^(growth * secs)), never below 1. */
export function multAt(growth: number, secs: number): number {
  if (!(growth > 0) || !(secs > 0)) return 1;
  return clamp(floor2(Math.exp(growth * secs)), 1, MAX_MULT);
}

/** Seconds needed to reach multiplier `m` (inverse of multAt), used to freeze the graph at the crash point. */
export const secsFor = (growth: number, m: number): number => (growth > 0 && m > 1 ? Math.log(m) / growth : 0);

/** What a cash-out would pay right now, rounded down. */
export const cashValue = (stake: number, mult: number): number => (stake > 0 && mult > 0 ? floor2(stake * mult) : 0);

// ---------------------------------------------------------------- colours and pills
export type Pill = "blue" | "purple" | "gold";
/** History ribbon colours: blue 1x-2x, purple 2x-10x, glowing gold from 10x. */
export const pillOf = (m: number): Pill => (m >= 10 ? "gold" : m >= 2 ? "purple" : "blue");

/** Hue of the big counter: neon green at 1x, gold around 5x, fiery red from 10x. */
export function multHue(m: number): number {
  const t = clamp(Math.log10(Math.max(1, m)), 0, 1);
  return Math.round(145 - t * 137);
}
export const multColor = (m: number): string => `hsl(${multHue(m)} 100% 58%)`;

// ---------------------------------------------------------------- milestones
/** The milestone multipliers passed between two readings (each one fires its fireworks once). */
export const milestonesCrossed = (prev: number, cur: number): number[] => MILESTONES.filter((m) => prev < m && cur >= m);
export const milestoneLevel = (m: number): number => Math.max(0, MILESTONES.indexOf(m as (typeof MILESTONES)[number]));

// ---------------------------------------------------------------- graph window
/** Nice grid step (1, 2 or 5 times a power of ten) giving about `lines` lines over `range`. */
export function niceStep(range: number, lines = 4): number {
  const raw = Math.max(range, 1e-9) / Math.max(1, lines);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
/** The visible time and multiplier range for the graph (it zooms out as the rocket climbs). */
export const viewWindow = (secs: number, mult: number): { tMax: number; yMax: number } => ({
  tMax: Math.max(10, secs * 1.12),
  yMax: Math.max(2, mult * 1.18),
});

// ---------------------------------------------------------------- wager helpers
export type Chip = "half" | "double" | "max";
/** New stake for the quick chips. Never above a known balance, never below one cent (0 when nothing can be staked). */
export function chipStake(kind: Chip, stake: number, balance: number | null): number {
  const cap = balance !== null && Number.isFinite(balance) ? floor2(Math.max(0, balance)) : Infinity;
  let v = kind === "half" ? stake / 2 : kind === "double" ? stake * 2 : cap;
  if (!Number.isFinite(v)) v = stake;
  v = Math.min(floor2(v), cap);
  return v >= 0.01 ? v : 0;
}

/** Auto cash-out multiplier typed by the player: at least 1.01, at most 1,000,000, two decimals. null = not usable. */
export function parseTarget(raw: string): number | null {
  const n = Number(String(raw ?? "").replace(",", ".").trim());
  if (!Number.isFinite(n) || n < 1.01) return null;
  return Math.min(MAX_MULT, floor2(n));
}

/** Newest first, capped. */
export const pushRecent = (list: number[], v: number, cap = 18): number[] => [v, ...list].slice(0, cap);

// ---------------------------------------------------------------- server answers
export interface RoundEnd { kind: "crashed" | "cashed"; crashPoint: number | null; multiplier: number; payout: number }

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Reads a finished crash round from what the hub keeps as `lastOut` (cash-out answer or a closed status answer). null = not a finished crash round. */
export function roundEnd(out: any): RoundEnd | null {
  if (!out || out.game !== "crash" || out.open === true || out.status === "open") return null;
  const cp = num(out.crashPoint);
  const crashPoint = cp !== null && cp >= 1 ? cp : null;
  const won = out.won === true || out.push === true || out.status === "won" || out.status === "push";
  return won
    ? { kind: "cashed", crashPoint, multiplier: Math.max(1, num(out.multiplier) ?? 1), payout: Math.max(0, num(out.payout) ?? 0) }
    : { kind: "crashed", crashPoint, multiplier: 0, payout: 0 };
}

// ---------------------------------------------------------------- live board (GET /games/crash/live)
export interface LivePlayer { tag: string; me: boolean; bet: number; state: "riding" | "cashed" | "crashed"; multiplier: number | null }

/** Defensive parse of the live feed: anything odd is dropped, never thrown. */
export function normalizeLive(json: any): { players: LivePlayer[]; recent: number[] } {
  const players: LivePlayer[] = [];
  for (const p of Array.isArray(json?.players) ? json.players : []) {
    const state = p?.state === "riding" || p?.state === "cashed" || p?.state === "crashed" ? p.state : null;
    const bet = num(p?.bet);
    if (!state || bet === null || typeof p?.tag !== "string") continue;
    players.push({ tag: p.tag.slice(0, 8), me: p.me === true, bet, state, multiplier: state === "cashed" ? num(p?.multiplier) : null });
    if (players.length >= 20) break;
  }
  const recent: number[] = [];
  for (const v of Array.isArray(json?.recent) ? json.recent : []) {
    const n = num(v);
    if (n !== null && n >= 1) recent.push(n);
    if (recent.length >= 18) break;
  }
  return { players, recent };
}
