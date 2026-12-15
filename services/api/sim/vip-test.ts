// Locks the 30-level VIP ladder: tier table (levels 0-30), unlock gating (deposits AND turnover), the profile payload,
// the "Almost there" rule, and the once-per-level grant plan. Pure checks, no database: `npm run test:vip`.
import {
  MAX_LEVEL, WAGER_MULTIPLIER, buildVipView, computeLevel, levelBonusEtb, levelMaxEtb, levelMinEtb, levelsToGrant, rankOf, wageringFor,
} from "../src/vip/levels.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The table below is typed out by hand from the product spec (it is NOT computed with the formulas in levels.ts).
// index 0 = level 1.
const MIN = [100, 3001, 6001, 9001, 12001, 15001, 18001, 21001, 24001, 27001, 30001, 33001, 36001, 39001, 42001, 45001, 48001, 51001, 54001, 57001, 60001, 63001, 66001, 69001, 72001, 75001, 78001, 81001, 84001, 87001];
const MAX = [3000, 6000, 9000, 12000, 15000, 18000, 21000, 24000, 27000, 30000, 33000, 36000, 39000, 42000, 45000, 48000, 51000, 54000, 57000, 60000, 63000, 66000, 69000, 72000, 75000, 78000, 81000, 84000, 87000, null];
const BONUS = [100, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600, 3900, 4200, 4500, 4800, 5100, 5400, 5700, 6000, 6300, 6600, 6900, 7200, 7500, 7800, 8100, 8400, 8700];
const RANK = ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Legend"];

ok("ladder has 30 levels", MAX_LEVEL === 30 && MIN.length === 30 && BONUS.length === 30);
ok("level 0 is Starter: min 0, no bonus", rankOf(0) === "Starter" && levelMinEtb(0) === 0 && levelBonusEtb(0) === 0);
let tableOk = true;
for (let l = 1; l <= 30; l++) {
  const rank = RANK[Math.floor((l - 1) / 5)];
  if (levelMinEtb(l) !== MIN[l - 1] || levelMaxEtb(l) !== MAX[l - 1] || levelBonusEtb(l) !== BONUS[l - 1] || rankOf(l) !== rank) {
    tableOk = false;
    console.log(`  level ${l}: got min ${levelMinEtb(l)} max ${levelMaxEtb(l)} bonus ${levelBonusEtb(l)} rank ${rankOf(l)}; want ${MIN[l - 1]} ${MAX[l - 1]} ${BONUS[l - 1]} ${rank}`);
  }
}
ok("levels 1-30: min, max, bonus and rank match the spec table", tableOk);
ok("Bronze bonuses are 100, 300, 600, 900, 1200", same([1, 2, 3, 4, 5].map(levelBonusEtb), [100, 300, 600, 900, 1200]));
ok("Silver to Legend start at 1500, 3000, 4500, 6000, 7500 and end at 2700, 4200, 5700, 7200, 8700",
  same([6, 11, 16, 21, 26].map(levelBonusEtb), [1500, 3000, 4500, 6000, 7500]) && same([10, 15, 20, 25, 30].map(levelBonusEtb), [2700, 4200, 5700, 7200, 8700]));
ok("each level above Bronze pays 300 ETB more than the one before", [...Array(25).keys()].every((i) => levelBonusEtb(i + 6) - levelBonusEtb(i + 5) === 300));
ok("all 30 bonuses add up to 130,600 ETB", [...Array(30).keys()].reduce((s, i) => s + levelBonusEtb(i + 1), 0) === 130600);

// thresholds: deposits and turnover equal
ok("0 ETB is level 0", computeLevel(0, 0) === 0);
ok("99 ETB is still level 0", computeLevel(99, 99) === 0);
ok("100 ETB unlocks level 1", computeLevel(100, 100) === 1);
ok("3,000 ETB is level 1, 3,001 ETB is level 2", computeLevel(3000, 3000) === 1 && computeLevel(3001, 3001) === 2);
ok("15,000 ETB is level 5 (Bronze), 15,001 ETB is level 6 (Silver)", computeLevel(15000, 15000) === 5 && computeLevel(15001, 15001) === 6);
ok("90,000 ETB and far above stays on level 30", computeLevel(90000, 90000) === 30 && computeLevel(5_000_000, 5_000_000) === 30);
let boundaryOk = true;
for (let l = 1; l <= 30; l++) {
  if (computeLevel(MIN[l - 1], MIN[l - 1]) !== l) boundaryOk = false;
  if (computeLevel(MIN[l - 1] - 0.01, MIN[l - 1] - 0.01) !== l - 1) boundaryOk = false;
}
ok("every level unlocks exactly at its minimum and not one cent before", boundaryOk);
ok("a decimal amount just under a minimum does not unlock it (3,000.50 is level 1)", computeLevel(3000.5, 3000.5) === 1);

// turnover gating (1x deposit turnover)
ok("deposits alone unlock nothing: 15,001 deposited, 0 wagered = level 0", computeLevel(15001, 0) === 0);
ok("turnover gates the level: 15,001 deposited, 3,000 wagered = level 1", computeLevel(15001, 3000) === 1);
ok("deposits gate the level too: 3,000 deposited, 100,000 wagered = level 1", computeLevel(3000, 100000) === 1);
ok("both must pass: 100,000 deposited, 14,999 wagered = level 5", computeLevel(100000, 14999) === 5);
ok("bad numbers never unlock anything", computeLevel(NaN, 1000) === 0 && computeLevel(1000, Infinity) === 0 && computeLevel(Infinity, Infinity) === 0 && computeLevel(-5, -5) === 0);

// idempotency plan: each level is planned once
ok("jumping from level 0 to 5 plans levels 1-5 once, in order", same(levelsToGrant(5, []), [1, 2, 3, 4, 5]));
ok("after those are paid, the plan is empty (a retry or a second request pays nothing)", levelsToGrant(5, [1, 2, 3, 4, 5]).length === 0);
ok("paying only the missing levels: level 3 with 1 paid plans 2 and 3", same(levelsToGrant(3, [1]), [2, 3]));
ok("a paid level above the current level is ignored", same(levelsToGrant(2, [5]), [1, 2]));
ok("never plans past level 30", levelsToGrant(99, []).length === 30);
ok("level 0 plans nothing", levelsToGrant(0, []).length === 0);

// 3x rollover
ok("wagering is 3x the bonus (100 -> 300, 8,700 -> 26,100)", WAGER_MULTIPLIER === 3 && wageringFor(100) === 300 && wageringFor(8700) === 26100);

// payload
const fresh = buildVipView({ deposit: 0, turnover: 0, claimed: [], promoEnabled: true });
ok("new player: Starter, level 0, next level 1 needs 100 deposited and 100 wagered, bonus 100",
  fresh.level === 0 && fresh.rankName === "Starter" && fresh.nextLevel === 1 && fresh.nextLevelTargetEtb === 100 && fresh.remainingDepositEtb === 100 && fresh.remainingTurnoverEtb === 100 && fresh.nextLevelBonusEtb === 100);
ok("payload has all the fields the app reads", ["level", "rankName", "cumulativeDepositEtb", "cumulativeTurnoverEtb", "nextLevel", "nextLevelTargetEtb", "remainingDepositEtb", "remainingTurnoverEtb", "nextLevelBonusEtb", "nearNextLevel", "tiers"].every((k) => k in fresh));

const mid = buildVipView({ deposit: 14600, turnover: 14600, claimed: [1, 2, 3, 4, 5], promoEnabled: true });
ok("14,600 / 14,600: level 5 Bronze, next is level 6 Silver at 15,001, 401 to go, bonus 1,500",
  mid.level === 5 && mid.rankName === "Bronze" && mid.nextLevel === 6 && mid.nextRankName === "Silver" && mid.nextLevelTargetEtb === 15001 && mid.remainingDepositEtb === 401 && mid.remainingTurnoverEtb === 401 && mid.nextLevelBonusEtb === 1500);
ok("401 ETB away is within 500: nearNextLevel is true", mid.nearNextLevel === true);
ok("exactly 500 away is near, 501 away is not",
  buildVipView({ deposit: 14501, turnover: 14501, claimed: [], promoEnabled: true }).nearNextLevel === true
  && buildVipView({ deposit: 14500, turnover: 14500, claimed: [], promoEnabled: true }).nearNextLevel === false);
const split = buildVipView({ deposit: 15001, turnover: 14000, claimed: [1, 2, 3, 4, 5], promoEnabled: true });
ok("near uses the LARGER remaining amount: deposit done but 1,001 of turnover left is not near", split.remainingDepositEtb === 0 && split.remainingTurnoverEtb === 1001 && split.nearNextLevel === false);
const top = buildVipView({ deposit: 95000, turnover: 95000, claimed: [...Array(30).keys()].map((i) => i + 1), promoEnabled: true });
ok("level 30 Legend: no next level, nothing remaining, not near",
  top.level === 30 && top.rankName === "Legend" && top.nextLevel === null && top.nextLevelTargetEtb === null && top.remainingDepositEtb === 0 && top.remainingTurnoverEtb === 0 && top.nextLevelBonusEtb === 0 && top.nearNextLevel === false);

const t3 = buildVipView({ deposit: 6500, turnover: 6500, claimed: [1, 2, 3], promoEnabled: true });
ok("tiers: 30 rows; levels 1-3 claimed, level 4 current, 5-30 locked",
  t3.tiers.length === 30 && t3.tiers.slice(0, 3).every((t) => t.status === "claimed") && t3.tiers[3]!.status === "current" && t3.tiers.slice(4).every((t) => t.status === "locked"));
ok("tiers: only the highest unlocked level is marked as the current level", t3.tiers.filter((t) => t.isCurrentLevel).length === 1 && t3.tiers[2]!.isCurrentLevel);
ok("tiers carry min, max and bonus (level 2: 3,001-6,000 pays 300; level 30 has no max)", t3.tiers[1]!.minEtb === 3001 && t3.tiers[1]!.maxEtb === 6000 && t3.tiers[1]!.bonusEtb === 300 && t3.tiers[29]!.maxEtb === null);
const pend = buildVipView({ deposit: 6500, turnover: 6500, claimed: [1], promoEnabled: false });
ok("unlocked but unpaid levels are reported as pending (promo off): 300 + 600 = 900, credited flags are honest",
  pend.pendingBonusEtb === 900 && pend.promoEnabled === false && pend.tiers[0]!.credited && !pend.tiers[1]!.credited && !pend.tiers[2]!.credited);

process.exit(fails ? 1 : 0);
