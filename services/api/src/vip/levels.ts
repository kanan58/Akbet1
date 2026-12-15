// 30-level VIP ladder. Pure functions only: no database, no clock, no imports, so the API, the tests and the profile payload
// all use the same numbers. Amounts are ETB (the same "coins" as the wallet).
//
//   Level 0  Starter   0 ETB bonus
//   Bronze   L1 100-3,000 (100)  L2 3,001-6,000 (300)  L3 6,001-9,000 (600)  L4 9,001-12,000 (900)  L5 12,001-15,000 (1,200)
//   Silver   L6-L10   15,001-30,000   bonus 1,500 ... 2,700  (+300 per level)
//   Gold     L11-L15  30,001-45,000   bonus 3,000 ... 4,200
//   Platinum L16-L20  45,001-60,000   bonus 4,500 ... 5,700
//   Diamond  L21-L25  60,001-75,000   bonus 6,000 ... 7,200
//   Legend   L26-L30  75,001-90,000+  bonus 7,500 ... 8,700
//
// A level unlocks only when BOTH cumulative confirmed deposits AND cumulative wagered turnover reach its minimum.

export const MAX_LEVEL = 30;
/** Bonus coins must be wagered this many times before they can be withdrawn. */
export const WAGER_MULTIPLIER = 3;
/** "Almost there": the larger of the two remaining amounts is at most this many ETB. */
export const NEAR_REMAINING_ETB = 500;
const STEP_ETB = 3000;
const BONUS_STEP_ETB = 300;
const FIRST_MIN_ETB = 100;

export type RankName = "Starter" | "Bronze" | "Silver" | "Gold" | "Platinum" | "Diamond" | "Legend";
export const RANKS: ReadonlyArray<RankName> = ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Legend"];

/** claimed = unlocked (levels 1..level), current = the level being worked on (level + 1), locked = further away. */
export type TierStatus = "claimed" | "current" | "locked";

export interface TierRow {
  level: number;
  rankName: RankName;
  minEtb: number;
  maxEtb: number | null;       // null on level 30 (no upper limit)
  bonusEtb: number;
  status: TierStatus;
  credited: boolean;           // true once this level's bonus has really been paid
  isCurrentLevel: boolean;     // the highest level the player has unlocked
}

export interface VipView {
  level: number;
  maxLevel: number;
  rankName: RankName;
  cumulativeDepositEtb: number;
  cumulativeTurnoverEtb: number;
  nextLevel: number | null;
  nextRankName: RankName | null;
  nextLevelTargetEtb: number | null;
  remainingDepositEtb: number;
  remainingTurnoverEtb: number;
  nextLevelBonusEtb: number;
  nearNextLevel: boolean;
  wageringMultiplier: number;
  promoEnabled: boolean;
  pendingBonusEtb: number;     // unlocked but not paid yet (promotion switched off, or the account is locked)
  tiers: TierRow[];
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const rankOf = (level: number): RankName =>
  level <= 0 ? "Starter" : RANKS[Math.min(RANKS.length - 1, Math.floor((level - 1) / 5))]!;

/** Smallest cumulative amount (deposits AND turnover) that unlocks the level. */
export const levelMinEtb = (level: number): number =>
  level <= 0 ? 0 : level === 1 ? FIRST_MIN_ETB : STEP_ETB * (level - 1) + 1;

/** Top of the level's band (null for the last level, which has no upper limit). Level 0 covers 0-99. */
export const levelMaxEtb = (level: number): number | null =>
  level <= 0 ? FIRST_MIN_ETB - 1 : level >= MAX_LEVEL ? null : STEP_ETB * level;

/** One-time bonus for reaching the level: 0, 100, 300, 600, 900, 1,200, then +300 per level up to 8,700. */
export const levelBonusEtb = (level: number): number =>
  level <= 0 ? 0 : level === 1 ? 100 : BONUS_STEP_ETB * (level - 1);

/** Wagering that must be completed before the bonus can be withdrawn. */
export const wageringFor = (bonusEtb: number): number => round2(bonusEtb * WAGER_MULTIPLIER);

/** Highest level whose minimum is reached by BOTH deposits and turnover (so by the smaller of the two). */
export function computeLevel(depositEtb: number, turnoverEtb: number): number {
  const d = Number.isFinite(depositEtb) ? depositEtb : 0;
  const t = Number.isFinite(turnoverEtb) ? turnoverEtb : 0;
  const effective = Math.min(d, t);
  for (let l = MAX_LEVEL; l >= 1; l--) if (effective >= levelMinEtb(l)) return l;
  return 0;
}

/** Levels 1..level that have not been paid yet, in ascending order. Calling it again after paying them returns []. */
export function levelsToGrant(level: number, claimed: Iterable<number>): number[] {
  const have = new Set(claimed);
  const out: number[] = [];
  for (let l = 1; l <= Math.min(MAX_LEVEL, level); l++) if (!have.has(l)) out.push(l);
  return out;
}

export function buildVipView(p: { deposit: number; turnover: number; claimed: Iterable<number>; promoEnabled: boolean }): VipView {
  const deposit = round2(Math.max(0, p.deposit));
  const turnover = round2(Math.max(0, p.turnover));
  const claimed = new Set(p.claimed);
  const level = computeLevel(deposit, turnover);
  const next = level >= MAX_LEVEL ? null : level + 1;
  const target = next === null ? null : levelMinEtb(next);
  const remainingDeposit = target === null ? 0 : Math.max(0, round2(target - deposit));
  const remainingTurnover = target === null ? 0 : Math.max(0, round2(target - turnover));
  const tiers: TierRow[] = [];
  let pending = 0;
  for (let l = 1; l <= MAX_LEVEL; l++) {
    const credited = claimed.has(l);
    if (l <= level && !credited) pending += levelBonusEtb(l);
    tiers.push({
      level: l,
      rankName: rankOf(l),
      minEtb: levelMinEtb(l),
      maxEtb: levelMaxEtb(l),
      bonusEtb: levelBonusEtb(l),
      status: l <= level ? "claimed" : l === level + 1 ? "current" : "locked",
      credited,
      isCurrentLevel: l === level,
    });
  }
  return {
    level,
    maxLevel: MAX_LEVEL,
    rankName: rankOf(level),
    cumulativeDepositEtb: deposit,
    cumulativeTurnoverEtb: turnover,
    nextLevel: next,
    nextRankName: next === null ? null : rankOf(next),
    nextLevelTargetEtb: target,
    remainingDepositEtb: remainingDeposit,
    remainingTurnoverEtb: remainingTurnover,
    nextLevelBonusEtb: next === null ? 0 : levelBonusEtb(next),
    nearNextLevel: next !== null && Math.max(remainingDeposit, remainingTurnover) <= NEAR_REMAINING_ETB,
    wageringMultiplier: WAGER_MULTIPLIER,
    promoEnabled: p.promoEnabled,
    pendingBonusEtb: round2(pending),
    tiers,
  };
}
