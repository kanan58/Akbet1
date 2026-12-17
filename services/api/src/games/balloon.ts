// Balloon (Pump): pure game math + fairness. No database access here.
//
// The player pumps a balloon up, one pump at a time. Before every pump the player decides: pump again (risk it) or cash out.
// Pump k lifts the multiplier to the published ladder value M_k = floor2(g^k). The balloon pops when the secret pop threshold says so.
//
// Fairness: ONE roll U = createRng(seed, roundId, 0).next() per round is fixed by the committed seed before the first pump, so the
// timing or number of requests can never change it and nothing the client sends is used. The balloon survives pump k iff
// U < q_k, where q_k = (rtp / 100) / M_k is the chance of reaching pump k. q only falls as k grows, so it pops at the first pump
// whose q_k is at or below U. Once the round is over the seed is revealed and anyone can recompute that pop point
// (GET /games/verify/:roundId).
//
// Payout: P(reach pump k) x M_k = rtp / 100 for every k, so EVERY cash-out strategy has the same expected return: the configured
// payout percent (50 - 100). Pops after the first pump have a constant chance of 1 - 1/g; pump 1 also carries the house edge.
import { createRng } from "./fair.js";
import { floor2 } from "./engine.js";

export const BALLOON_RISKS = ["low", "medium", "high"] as const;
export type BalloonRisk = (typeof BALLOON_RISKS)[number];
export const isBalloonRisk = (r: unknown): r is BalloonRisk => typeof r === "string" && (BALLOON_RISKS as readonly string[]).includes(r);

// Growth per pump as an exact fraction (no floating point in the ladder) and the number of pumps that fills the balloon.
const PROFILE: Record<BalloonRisk, { num: bigint; den: bigint; pumps: number }> = {
  low: { num: 108n, den: 100n, pumps: 40 },      // x1.08 per pump, max about 21.72x
  medium: { num: 118n, den: 100n, pumps: 30 },   // x1.18 per pump, max about 143.37x
  high: { num: 135n, den: 100n, pumps: 20 },     // x1.35 per pump, max about 403.31x
};

export type BalloonEnd = "pop" | "cashout" | "clear" | "cap" | "expired";
export const BALLOON_ENDS: readonly BalloonEnd[] = ["pop", "cashout", "clear", "cap", "expired"];

export const balloonMaxPumps = (risk: BalloonRisk): number => {
  if (!isBalloonRisk(risk)) throw new RangeError("unknown risk level");
  return PROFILE[risk].pumps;
};

/** Multiplier after `pump` pumps: floor2(g^pump), computed in exact integer arithmetic. 0 before the first pump. */
export function balloonMultiplier(risk: BalloonRisk, pump: number): number {
  const max = balloonMaxPumps(risk);
  if (!Number.isInteger(pump) || pump < 0 || pump > max) throw new RangeError(`pump must be 0 - ${max}`);
  if (pump === 0) return 0;
  const p = PROFILE[risk], k = BigInt(pump);
  return Number((p.num ** k * 100n) / (p.den ** k)) / 100;
}

/** Chance (0 - 1) of reaching pump k without popping, for a payout percent. 1 for pump 0. */
export function balloonClearChance(rtp: number, risk: BalloonRisk, pump: number): number {
  return pump === 0 ? 1 : rtp / 100 / balloonMultiplier(risk, pump);
}
/** Chance (percent) that pump k pops the balloon, given it survived the pumps before it. */
export function balloonPopChance(rtp: number, risk: BalloonRisk, pump: number): number {
  if (!Number.isInteger(pump) || pump < 1 || pump > balloonMaxPumps(risk)) throw new RangeError("pump out of range");
  return Math.round((1 - balloonClearChance(rtp, risk, pump) / balloonClearChance(rtp, risk, pump - 1)) * 1e6) / 1e4;
}

/** The round's single secret roll, fixed by the committed seed. */
export const balloonRoll = (seed: string, roundId: string): number => createRng(seed, roundId, 0).next();
/** Does the balloon survive pump k? (It does iff the round's roll is below the chance of reaching pump k.) */
export const balloonSurvives = (seed: string, roundId: string, risk: BalloonRisk, rtp: number, pump: number): boolean =>
  balloonRoll(seed, roundId) < balloonClearChance(rtp, risk, pump);
/** The pump that pops the balloon (1 = the very first pump), or null if it would survive every pump. */
export function balloonPopAt(seed: string, roundId: string, risk: BalloonRisk, rtp: number): number | null {
  const u = balloonRoll(seed, roundId);
  for (let k = 1; k <= balloonMaxPumps(risk); k++) if (!(u < balloonClearChance(rtp, risk, k))) return k;
  return null;
}

export const balloonLadder = (rtp: number, risk: BalloonRisk) =>
  Array.from({ length: balloonMaxPumps(risk) }, (_, i) => ({
    pump: i + 1,
    multiplier: balloonMultiplier(risk, i + 1),
    popChance: balloonPopChance(rtp, risk, i + 1),
    clearChance: Math.floor(balloonClearChance(rtp, risk, i + 1) * 1e6) / 1e4,
  }));
export const balloonLadders = (rtp: number) =>
  Object.fromEntries(BALLOON_RISKS.map((r) => [r, balloonLadder(rtp, r)])) as Record<BalloonRisk, ReturnType<typeof balloonLadder>>;

export interface BalloonState {
  seed: string; seedHash: string;
  risk: BalloonRisk;
  pumps: number;                               // pumps the balloon has survived so far
  last?: { key: string; payload: unknown };    // result of the latest keyed action (idempotent retries)
}

// What the player may see while the round is open. Never contains the seed, the roll or the pop point.
export function balloonOpenView(p: { roundId: string; bet: number; rtp: number; state: BalloonState; balance?: string | number }) {
  const s = p.state, max = balloonMaxPumps(s.risk);
  const next = s.pumps < max
    ? { pump: s.pumps + 1, popChance: balloonPopChance(p.rtp, s.risk, s.pumps + 1), multiplier: balloonMultiplier(s.risk, s.pumps + 1) }
    : null;
  return {
    roundId: p.roundId,
    game: "balloon",
    status: "open",
    bet: p.bet,
    risk: s.risk,
    pumps: s.pumps,
    maxPumps: max,
    multiplier: balloonMultiplier(s.risk, s.pumps),
    canCashout: s.pumps > 0,
    next,
    seedHash: s.seedHash,
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
}

// The multiplier a finished round must have been settled with: 0 after a pop, 1 for a refunded round, else the ladder value.
export const balloonSettledMultiplier = (risk: BalloonRisk, end: BalloonEnd, pumps: number): number =>
  end === "pop" ? 0 : end === "expired" && pumps === 0 ? 1 : balloonMultiplier(risk, pumps);

// outcome = { risk, pumps, end, multiplier, popAt? }. The pop (or the survival of every pump) must be what the seed gives.
export function recomputeBalloon(seed: string, roundId: string, rtp: number, outcome: any): boolean {
  try {
    const risk = outcome.risk, end: BalloonEnd = outcome.end, pumps = outcome.pumps;
    if (!isBalloonRisk(risk) || !BALLOON_ENDS.includes(end)) return false;
    const max = balloonMaxPumps(risk);
    if (!Number.isInteger(pumps) || pumps < 0 || pumps > max) return false;
    const u = balloonRoll(seed, roundId);
    if (pumps > 0 && !(u < balloonClearChance(rtp, risk, pumps))) return false;      // every pump it survived was survivable
    if (end === "pop") {
      if (pumps >= max || outcome.popAt !== pumps + 1) return false;
      if (u < balloonClearChance(rtp, risk, pumps + 1)) return false;                // the next pump really pops
    } else if (outcome.popAt !== undefined) return false;
    if (end === "clear" && pumps !== max) return false;
    if ((end === "cashout" || end === "cap") && pumps < 1) return false;
    return outcome.multiplier === balloonSettledMultiplier(risk, end, pumps);
  } catch {
    return false;
  }
}
