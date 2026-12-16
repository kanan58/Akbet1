// Pure helpers for the Rock Paper Scissors screen (no React, no DOM), so they can be tested on their own.

export const PICKS = ["rock", "paper", "scissors"] as const;
export type Pick = (typeof PICKS)[number];
export type Result = "win" | "tie" | "loss";
export const isPick = (p: unknown): p is Pick => (PICKS as readonly unknown[]).includes(p);

/** The bonus ring has 12 segments in a repeating win / tie / loss pattern, so each outcome owns 4 of them (the house picks uniformly: 1/3 each). */
export const SEGMENTS = 12;
export const SEG_DEG = 360 / SEGMENTS;
export const segmentType = (i: number): Result => (["win", "tie", "loss"] as const)[((i % 3) + 3) % 3]!;

/** A ring segment of the wanted outcome. `r` in [0, 1) picks one of its 4 segments. */
export function segmentFor(result: Result, r: number): number {
  const base = result === "win" ? 0 : result === "tie" ? 1 : 2;
  return base + 3 * Math.min(3, Math.max(0, Math.floor(r * 4)));
}

/** Final ring rotation in degrees (clockwise, at least `minTurns` full turns past `from`) that puts the centre of segment `seg` under the pointer at the top. */
export function landAngle(from: number, seg: number, minTurns = 2): number {
  const target = (((360 - (seg * SEG_DEG + SEG_DEG / 2)) % 360) + 360) % 360;
  const f = ((from % 360) + 360) % 360;
  const delta = (((target - f) % 360) + 360) % 360;
  return from + minTurns * 360 + delta;
}

/** One entry of GET /games/history for the W / T / L strip. */
export function pillOf(r: { status?: unknown; multiplier?: unknown }): { kind: "w" | "t" | "l"; m: number } {
  const m = Number(r.multiplier) || 0;
  const kind = r.status === "won" ? "w" : r.status === "push" ? "t" : r.status === "lost" ? "l" : m > 1 ? "w" : m === 1 ? "t" : "l";
  return { kind, m };
}

/** 1.9 -> "1.9", 1 -> "1", 0 -> "0", 1.234 -> "1.23" */
export const fmtX = (m: number): string => String(Number((Number(m) || 0).toFixed(2)));

/** Delays (ms) between LED hand changes while the ring slows down; the sum stays under the landing time. */
export const SETTLE_DELAYS = [70, 75, 85, 95, 110, 130, 155, 190, 230];
export const LAND_MS = 1300;
export const LOCK_MS = 1350;
