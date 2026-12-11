import type { Rng } from '../fair.js';

export const CRASH_EDGE_PERCENT = 1;
const GROWTH_PER_SEC = 0.1; // multiplier(t) = e^(0.1 t): ~2x at 6.9s

/** Crash point in hundredths (>= 100). P(crash >= x) = 0.99 / x. */
export function crashPoint(rng: Rng): number {
  const r = rng.next();
  return Math.max(100, Math.floor((100 - CRASH_EDGE_PERCENT) / (1 - r)));
}

export const multiplierAt = (elapsedMs: number): number =>
  Math.floor(100 * Math.exp((GROWTH_PER_SEC * Math.max(0, elapsedMs)) / 1000));

export const crashInit = (rng: Rng, now: number) => ({ state: { crashPoint: crashPoint(rng), startedAt: now } });

/** Server clock decides. Returns payout multiplier (hundredths), or 0 if already crashed. */
export function crashCashout(state: { crashPoint: number; startedAt: number }, now: number): number {
  const m = multiplierAt(now - state.startedAt);
  return m >= state.crashPoint ? 0 : m;
}

/** Fields safe to send to the client while the round is open (crash point stays secret). */
export const crashPublic = (s: { startedAt: number }) => ({ startedAt: s.startedAt });
