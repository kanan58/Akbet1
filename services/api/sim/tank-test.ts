// Pure (no database) checks for the Tank game: payout percent validation, exact RTP of the ladder for every stage and payout
// percent, seed-derived rolls, Monte Carlo RTP of "cash out at stage k" strategies, and proof / recompute / tamper tests.
//   npm run test:tank
import { createHash } from "node:crypto";
import * as A from "../src/games/arcade.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => { console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : "")); if (!cond) fails++; };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const seedFor = (i: number) => createHash("sha256").update(`tank-test-${i}`).digest("hex");
const RTPS = [50, 50.01, 70, 85, 92.5, 99.99, 100];

// ---- payout percent (super admin setting): 50..100 inclusive ----
ok("payout percent 50 and 100 are accepted (inclusive)", A.tankPayoutPercent(50) === 50 && A.tankPayoutPercent(100) === 100);
ok("payout percent 85 / 92.5 / 99.99 are accepted", A.tankPayoutPercent(85) === 85 && A.tankPayoutPercent(92.5) === 92.5 && A.tankPayoutPercent(99.99) === 99.99);
ok("payout percent below 50 is rejected", throws(() => A.tankPayoutPercent(49.99)) && throws(() => A.tankPayoutPercent(0)) && throws(() => A.tankPayoutPercent(-5)) && throws(() => A.tankPayoutPercent(49)));
ok("payout percent above 100 is rejected", throws(() => A.tankPayoutPercent(100.01)) && throws(() => A.tankPayoutPercent(101)) && throws(() => A.tankPayoutPercent(1000)));
ok("payout percent that is not a plain number is rejected", throws(() => A.tankPayoutPercent("85")) && throws(() => A.tankPayoutPercent(NaN)) && throws(() => A.tankPayoutPercent(Infinity)) && throws(() => A.tankPayoutPercent(undefined)) && throws(() => A.tankPayoutPercent(null)));
ok("payout percent with more than 2 decimals is rejected", throws(() => A.tankPayoutPercent(85.123)));

// ---- ladder ----
ok("stages are 1 - 15", A.TANK_STAGES === 15 && A.TANK_SURVIVE.length === 15 && A.TANK_SURVIVE[0] === 0.93 && A.TANK_SURVIVE[14] === 0.65);
ok("stage 0 pays 0 and stage 16 / fractions are rejected", A.tankMultiplier(85, 0) === 0 && throws(() => A.tankMultiplier(85, 16)) && throws(() => A.tankMultiplier(85, -1)) && throws(() => A.tankMultiplier(85, 1.5)));
{
  let never = true, close = true, mono = true, bad = "";
  for (const rtp of RTPS) {
    let prev = 0;
    for (let k = 1; k <= 15; k++) {
      const m = A.tankMultiplier(rtp, k), p = A.tankClearChance(k);
      if (m * p > rtp / 100 + 1e-12) { never = false; bad = `rtp=${rtp} k=${k}`; }
      if (m * p < rtp / 100 - 0.01 * p - 1e-12) close = false;  // floored to cents: loses at most 0.01 x chance
      if (m < prev) mono = false;
      prev = m;
    }
  }
  ok("cashing out at ANY stage returns at most the payout percent in expectation", never, bad);
  ok("... and within one cent of it (cent rounding only), for every stage and percent 50..100", close);
  ok("multipliers never fall as stages are cleared", mono);
  console.log("INFO @85%:", A.tankLadder(85).map((l) => `${l.stage}:${l.multiplier}x`).join(" "));
}

// ---- rolls are the seed's ----
{
  const seed = seedFor(1), id = "11111111-1111-4111-8111-111111111111";
  ok("roll is deterministic and in [0,1)", A.tankRoll(seed, id, 3) === A.tankRoll(seed, id, 3) && A.tankRoll(seed, id, 3) >= 0 && A.tankRoll(seed, id, 3) < 1);
  ok("another stage or round gives another roll", A.tankRoll(seed, id, 3) !== A.tankRoll(seed, id, 4) && A.tankRoll(seed, id, 3) !== A.tankRoll(seed, "22222222-2222-4222-8222-222222222222", 3));
}

// ---- Monte Carlo: strategy "advance until stage k, then cash out" ----
{
  const N = 200_000;
  const wins: boolean[][] = [];
  for (let i = 0; i < N; i++) { const s = seedFor(i), row: boolean[] = []; for (let k = 1; k <= 15; k++) row.push(A.tankSurvives(s, "mc", k)); wins.push(row); }
  let worstZ = 0, desc = "";
  for (const rtp of [85, 100]) for (const k of [1, 3, 5, 8, 10, 15]) {
    const m = A.tankMultiplier(rtp, k), p = A.tankClearChance(k);
    const er = m * p, varr = m * m * p - er * er;
    let paid = 0;
    for (const row of wins) { let clear = true; for (let j = 0; j < k; j++) if (!row[j]) { clear = false; break; } if (clear) paid += m; }
    const z = Math.abs(paid / N - er) / Math.sqrt(varr / N);
    if (z > worstZ) { worstZ = z; desc = `rtp=${rtp} cash out at ${k}: ${(paid / N * 100).toFixed(2)}% vs exact ${(er * 100).toFixed(2)}%`; }
  }
  ok(`Monte Carlo RTP of "cash out at stage k" matches the exact RTP (worst ${worstZ.toFixed(2)} sigma, ${desc})`, worstZ < 4.5);
  let worstP = 0;
  for (let k = 1; k <= 15; k++) { let c = 0; for (const row of wins) if (row[k - 1]) c++; worstP = Math.max(worstP, Math.abs(c / N - A.TANK_SURVIVE[k - 1]!)); }
  ok(`each stage is survived with its published chance (max deviation ${worstP.toFixed(4)}, limit 0.005)`, worstP < 0.005);
}

// ---- proof + recompute + tamper ----
const jsonb = (v: any) => JSON.parse(JSON.stringify(v));
function play(seed: string, id: string, rtp: number, want: number, end: A.TankEnd) {
  const steps: A.TankStep[] = []; let cleared = 0;
  for (let k = 1; k <= want; k++) { const win = A.tankSurvives(seed, id, k); steps.push({ stage: k, win }); if (!win) return A.canonical({ steps, stages: cleared, end: "loss", multiplier: 0 }); cleared++; }
  return A.canonical({ steps, stages: cleared, end, multiplier: A.tankSettledMultiplier(rtp, end, cleared) });
}
{
  const id = "33333333-3333-4333-8333-333333333333";
  let loss: any, cash: any, seedLoss = "", seedCash = "";
  for (let i = 0; !(loss && cash); i++) {
    const s = seedFor(1000 + i);
    const o = play(s, id, 85, 6, "cashout");
    if (o.end === "loss" && !loss) { loss = o; seedLoss = s; }
    if (o.end === "cashout" && !cash) { cash = o; seedCash = s; }
  }
  ok("genuine loss and cash-out rounds verify (also after a jsonb round trip)",
    A.recomputeTank(seedLoss, id, 85, loss) && A.recomputeTank(seedCash, id, 85, cash) && A.recomputeTank(seedCash, id, 85, jsonb(cash)) && A.recomputeArcade("tank", seedCash, id, 85, jsonb(cash)));
  const proof = A.signArcadeProof(seedCash, id, "tank", cash, 85);
  ok("proof verifies and rejects a changed outcome", A.verifyArcadeProof(proof, "tank", jsonb(cash)) && !A.verifyArcadeProof(proof, "tank", { ...cash, stages: cash.stages + 1 }));
  ok("a refunded round with no stage verifies (multiplier 1)", A.recomputeTank(seedCash, id, 85, A.canonical({ steps: [], stages: 0, end: "expired", multiplier: 1 })));
  const flip = { ...cash, steps: cash.steps.map((s: any, i: number) => (i === 2 ? { ...s, win: !s.win } : s)) };
  ok("recompute rejects a flipped roll", !A.recomputeTank(seedCash, id, 85, flip));
  ok("recompute rejects a wrong multiplier", !A.recomputeTank(seedCash, id, 85, { ...cash, multiplier: cash.multiplier + 0.01 }));
  ok("recompute rejects the wrong payout percent", !A.recomputeTank(seedCash, id, 70, cash));
  ok("recompute rejects a wrong end label (cashout shown as loss / clear)", !A.recomputeTank(seedCash, id, 85, { ...cash, end: "loss" }) && !A.recomputeTank(seedCash, id, 85, { ...cash, end: "clear", multiplier: A.tankMultiplier(85, cash.stages) }));
  ok("recompute rejects a skipped stage and steps after a loss",
    !A.recomputeTank(seedCash, id, 85, { ...cash, steps: cash.steps.slice(1) }) &&
    !A.recomputeTank(seedLoss, id, 85, { ...loss, steps: [...loss.steps, { stage: loss.steps.length + 1, win: true }] }));
  ok("recompute rejects an unknown end and extra stages", !A.recomputeTank(seedCash, id, 85, { ...cash, end: "boom" }) && !A.recomputeTank(seedCash, id, 85, { ...cash, steps: Array.from({ length: 16 }, (_, i) => ({ stage: i + 1, win: true })) }));
  ok("clearing all 15 stages ('clear') only verifies when every roll was a win", (() => {
    for (let i = 0; i < 200000; i++) {
      const s = seedFor(5000000 + i);
      if (Array.from({ length: 15 }, (_, k) => A.tankSurvives(s, id, k + 1)).every(Boolean)) {
        const o = A.canonical({ steps: Array.from({ length: 15 }, (_, k) => ({ stage: k + 1, win: true })), stages: 15, end: "clear", multiplier: A.tankMultiplier(85, 15) });
        return A.recomputeTank(s, id, 85, o) && !A.recomputeTank(seedCash, id, 85, o);
      }
    }
    return false; // about 2.7% of seeds clear all 15 stages, so this is never reached
  })());
}

console.log(fails ? `\n${fails} tank check(s) FAILED` : "\nall tank checks passed");
process.exit(fails ? 1 : 0);
