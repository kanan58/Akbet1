// Pure helpers for the Mines screen (no React, no DOM), so they can be unit-tested:  npm run test:mines
// Nothing here decides a result: tile outcomes and payouts always come from the server.

/** Auto cash-out targets. 0 = off. */
export const AUTO_CHIPS = [0, 1.5, 2, 3, 5, 10] as const;
export type AutoTarget = (typeof AUTO_CHIPS)[number];
export const isAutoTarget = (v: unknown): v is AutoTarget => AUTO_CHIPS.some((c) => c === v);

export const floor2 = (v: number): number => Math.floor(v * 100 + 1e-9) / 100;

export interface LadderPill { i: number; m: number; state: "done" | "now" | "next" | "far" }
/**
 * The multiplier ladder: the multiplier after 1, 2, 3 ... safe gems. `found` is how many gems are uncovered, so the
 * current step is index found - 1 and the next one is index found. Only a small window around it is returned.
 */
export function ladderWindow(steps: number[], found: number, before = 2, after = 5): LadderPill[] {
  if (!steps.length) return [];
  const cur = Math.max(0, Math.min(found, steps.length));           // number of completed steps
  const start = Math.max(0, cur - 1 - before);
  const end = Math.min(steps.length, cur + after);
  const out: LadderPill[] = [];
  for (let i = start; i < end; i++) {
    out.push({ i, m: steps[i]!, state: i < cur - 1 ? "done" : i === cur - 1 ? "now" : i === cur ? "next" : "far" });
  }
  return out;
}

/** True when the live multiplier reached the player's auto cash-out target (once per round, never while a request is running). */
export function shouldAutoCash(p: { live: boolean; auto: number; mult: number; found: number; busy: boolean; alreadyFired: boolean }): boolean {
  return p.live && p.auto > 0 && p.found > 0 && !p.busy && !p.alreadyFired && p.mult >= p.auto;
}

/** Celebration size of a cash-out: 0 none, 1 nice (2x+), 2 big (5x+), 3 mega (20x+). */
export const winTier = (m: number): 0 | 1 | 2 | 3 => (m >= 20 ? 3 : m >= 5 ? 2 : m >= 2 ? 1 : 0);

/** What the next safe gem would pay, and the profit if the player cashes out now. */
export function outlook(amount: number, mult: number, nextMult: number | null): { nextPayout: number | null; profit: number } {
  return { nextPayout: nextMult && nextMult > 0 ? floor2(amount * nextMult) : null, profit: mult > 0 ? floor2(amount * mult - amount) : 0 };
}
