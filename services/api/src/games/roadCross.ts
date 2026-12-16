// Road Cross ("Chicken Cross"): pure game math + fairness. No database access here.
//
// The player crosses up to ROAD_LANES lanes of traffic, one lane at a time. Before every lane the player decides: step forward
// (risk it) or cash out. Lane k is survived with the published chance roadSurviveBp(risk, k): the chance starts high and falls
// lane by lane (faster traffic), down to a floor, and a higher risk level starts lower and falls faster.
//
// Fairness: the roll for lane k is createRng(seed, roundId, k).next(), fixed by the committed seed before the round starts, so the
// timing or number of requests can never change it and nothing the client sends is used. Once the round is over the seed is
// revealed and anyone can recompute every roll (GET /games/verify/:roundId).
//
// Payout: multiplier(k) = floor2(rtp / 100 / P(clear k lanes in a row)). The multiplier is the RTP divided by the chance of reaching
// it, so every stopping strategy has the same expected return: the configured payout percent (50 - 100).
import { createRng } from "./fair.js";
import { floor2 } from "./engine.js";

export const ROAD_LANES = 20;
export const ROAD_RISKS = ["easy", "medium", "hard", "hardcore"] as const;
export type RoadRisk = (typeof ROAD_RISKS)[number];
export const isRoadRisk = (r: unknown): r is RoadRisk => typeof r === "string" && (ROAD_RISKS as readonly string[]).includes(r);

// Survival chance of lane k in 1/10000: max(floor, start - step * (k - 1)). All integers, so server and tests agree exactly.
const PROFILE: Record<RoadRisk, { start: number; step: number; floor: number }> = {
  easy: { start: 9700, step: 30, floor: 9000 },
  medium: { start: 9300, step: 80, floor: 7800 },
  hard: { start: 8800, step: 120, floor: 6800 },
  hardcore: { start: 8000, step: 150, floor: 5800 },
};

export type RoadEnd = "loss" | "cashout" | "clear" | "cap" | "expired";
export const ROAD_ENDS: readonly RoadEnd[] = ["loss", "cashout", "clear", "cap", "expired"];

export function roadSurviveBp(risk: RoadRisk, lane: number): number {
  if (!isRoadRisk(risk)) throw new RangeError("unknown risk level");
  if (!Number.isInteger(lane) || lane < 1 || lane > ROAD_LANES) throw new RangeError(`lane must be 1 - ${ROAD_LANES}`);
  const p = PROFILE[risk];
  return Math.max(p.floor, p.start - p.step * (lane - 1));
}

export const roadRoll = (seed: string, roundId: string, lane: number): number => createRng(seed, roundId, lane).next();
export const roadSurvives = (seed: string, roundId: string, risk: RoadRisk, lane: number): boolean =>
  roadRoll(seed, roundId, lane) * 10000 < roadSurviveBp(risk, lane);

// Chance of clearing the first `lane` lanes in a row (lane 0 = 1).
export function roadClearChance(risk: RoadRisk, lane: number): number {
  let p = 1;
  for (let i = 1; i <= lane; i++) p *= roadSurviveBp(risk, i) / 10000;
  return p;
}
// Multiplier after `lane` cleared lanes. 0 before the first one.
export function roadMultiplier(rtp: number, risk: RoadRisk, lane: number): number {
  if (!Number.isInteger(lane) || lane < 0 || lane > ROAD_LANES) throw new RangeError(`lane must be 0 - ${ROAD_LANES}`);
  return lane === 0 ? 0 : floor2(rtp / 100 / roadClearChance(risk, lane));
}
export const roadLadder = (rtp: number, risk: RoadRisk) =>
  Array.from({ length: ROAD_LANES }, (_, i) => ({
    lane: i + 1,
    surviveChance: roadSurviveBp(risk, i + 1) / 100,
    clearChance: Math.floor(roadClearChance(risk, i + 1) * 1e6) / 1e4,
    multiplier: roadMultiplier(rtp, risk, i + 1),
  }));
export const roadLadders = (rtp: number) => Object.fromEntries(ROAD_RISKS.map((r) => [r, roadLadder(rtp, r)])) as Record<RoadRisk, ReturnType<typeof roadLadder>>;

export interface RoadStep { lane: number; win: boolean }
export interface RoadState {
  seed: string; seedHash: string;
  risk: RoadRisk;
  lane: number;                                // lanes cleared so far
  steps: RoadStep[];
  last?: { key: string; payload: unknown };    // result of the latest keyed action (idempotent retries)
}

// What the player may see while the round is open. Never contains the seed or a future roll.
export function roadOpenView(p: { roundId: string; bet: number; rtp: number; state: RoadState; balance?: string | number }) {
  const s = p.state;
  const next = s.lane < ROAD_LANES
    ? { lane: s.lane + 1, surviveChance: roadSurviveBp(s.risk, s.lane + 1) / 100, multiplier: roadMultiplier(p.rtp, s.risk, s.lane + 1) }
    : null;
  return {
    roundId: p.roundId,
    game: "roadcross",
    status: "open",
    bet: p.bet,
    risk: s.risk,
    lane: s.lane,
    lanes: ROAD_LANES,
    multiplier: roadMultiplier(p.rtp, s.risk, s.lane),
    canCashout: s.lane > 0,
    next,
    steps: s.steps,
    seedHash: s.seedHash,
    ...(p.balance !== undefined ? { balance: p.balance } : {}),
  };
}

// The multiplier a finished round must have been settled with: 0 after a loss, 1 for a refunded round, else the ladder value.
export const roadSettledMultiplier = (rtp: number, risk: RoadRisk, end: RoadEnd, cleared: number): number =>
  end === "loss" ? 0 : end === "expired" && cleared === 0 ? 1 : roadMultiplier(rtp, risk, cleared);

// outcome = { risk, steps, cleared, end, multiplier }. Every roll must be what the seed gives for that lane.
export function recomputeRoadCross(seed: string, roundId: string, rtp: number, outcome: any): boolean {
  try {
    const risk = outcome.risk;
    const steps: RoadStep[] = outcome.steps;
    const end: RoadEnd = outcome.end;
    if (!isRoadRisk(risk) || !Array.isArray(steps) || !ROAD_ENDS.includes(end) || steps.length > ROAD_LANES) return false;
    let cleared = 0;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i]!;
      if (st.lane !== i + 1) return false;                                   // lanes are crossed in order, none skipped
      if (st.win !== roadSurvives(seed, roundId, risk, st.lane)) return false; // the roll is the seed's roll
      if (st.win) cleared++;
      else if (i !== steps.length - 1) return false;                          // nothing after a hit
    }
    const lost = steps.length > 0 && !steps[steps.length - 1]!.win;
    if ((end === "loss") !== lost) return false;
    if (outcome.cleared !== cleared) return false;
    if (end === "clear" && cleared !== ROAD_LANES) return false;
    if ((end === "cashout" || end === "cap") && cleared < 1) return false;
    return outcome.multiplier === roadSettledMultiplier(rtp, risk, end, cleared);
  } catch {
    return false;
  }
}
