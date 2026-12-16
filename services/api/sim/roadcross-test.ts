// Pure (no database) checks for Road Cross: lane odds per risk level, exact RTP of the ladder for every lane and payout percent,
// seed-derived rolls, Monte Carlo RTP of "cross k lanes, then cash out" strategies, and proof / recompute / tamper tests.
//   npm run test:roadcross
import { createHash } from "node:crypto";
import * as A from "../src/games/arcade.ts";
import * as R from "../src/games/roadCross.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => { console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : "")); if (!cond) fails++; };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const seedFor = (i: number) => createHash("sha256").update(`roadcross-test-${i}`).digest("hex");
const RTPS = [50, 50.01, 70, 85, 92.5, 99.99, 100];
const ID = "11111111-1111-4111-8111-111111111111";

// ---- lane odds ----
ok("20 lanes and four risk levels", R.ROAD_LANES === 20 && R.ROAD_RISKS.length === 4);
ok("lane 1 chance: easy 97%, medium 93%, hard 88%, hardcore 80%", R.roadSurviveBp("easy", 1) === 9700 && R.roadSurviveBp("medium", 1) === 9300 && R.roadSurviveBp("hard", 1) === 8800 && R.roadSurviveBp("hardcore", 1) === 8000);
{
  let falling = true, floored = true, harder = true;
  for (const risk of R.ROAD_RISKS) for (let k = 2; k <= 20; k++) { if (R.roadSurviveBp(risk, k) > R.roadSurviveBp(risk, k - 1)) falling = false; }
  for (let k = 1; k <= 20; k++) for (let i = 1; i < R.ROAD_RISKS.length; i++) if (R.roadSurviveBp(R.ROAD_RISKS[i]!, k) >= R.roadSurviveBp(R.ROAD_RISKS[i - 1]!, k)) harder = false;
  for (const risk of R.ROAD_RISKS) if (R.roadSurviveBp(risk, 20) < 5800) floored = false;
  ok("traffic gets faster: the chance never rises lane by lane, and a higher risk is always riskier", falling && harder);
  ok("chance never falls below its floor (58% at the very worst)", floored);
}
ok("lane 0, lane 21, fractions and unknown risk are rejected", throws(() => R.roadSurviveBp("easy", 0)) && throws(() => R.roadSurviveBp("easy", 21)) && throws(() => R.roadSurviveBp("easy", 1.5)) && throws(() => R.roadSurviveBp("nope" as any, 1)));

// ---- ladder ----
ok("lane 0 pays 0; lane 21 and fractions are rejected", R.roadMultiplier(85, "easy", 0) === 0 && throws(() => R.roadMultiplier(85, "easy", 21)) && throws(() => R.roadMultiplier(85, "easy", -1)) && throws(() => R.roadMultiplier(85, "easy", 2.5)));
{
  let never = true, close = true, mono = true, bad = "";
  for (const risk of R.ROAD_RISKS) for (const rtp of RTPS) {
    let prev = 0;
    for (let k = 1; k <= 20; k++) {
      const m = R.roadMultiplier(rtp, risk, k), p = R.roadClearChance(risk, k);
      if (m * p > rtp / 100 + 1e-12) { never = false; bad = `${risk} rtp=${rtp} k=${k}`; }
      if (m * p < rtp / 100 - 0.01 * p - 1e-12) close = false;
      if (m < prev) mono = false;
      prev = m;
    }
  }
  ok("cashing out at ANY lane returns at most the payout percent in expectation, for every risk", never, bad);
  ok("... and within one cent of it (cent rounding only)", close);
  ok("multipliers never fall as lanes are crossed", mono);
  for (const risk of R.ROAD_RISKS) console.log(`INFO ${risk} @85%:`, R.roadLadder(85, risk).filter((l) => [1, 3, 5, 10, 20].includes(l.lane)).map((l) => `${l.lane}:${l.multiplier}x`).join(" "));
}

// ---- rolls are the seed's ----
{
  const seed = seedFor(1);
  const a = R.roadRoll(seed, ID, 3);
  ok("roll is deterministic and in [0,1)", a === R.roadRoll(seed, ID, 3) && a >= 0 && a < 1);
  ok("another lane or round gives another roll", a !== R.roadRoll(seed, ID, 4) && a !== R.roadRoll(seed, "22222222-2222-4222-8222-222222222222", 3));
  ok("survives() is the roll against the published chance", R.roadSurvives(seed, ID, "medium", 3) === (a * 10000 < R.roadSurviveBp("medium", 3)));
}

// ---- Monte Carlo: strategy "cross k lanes, then cash out" ----
{
  const N = 120_000;
  let worstZ = 0, desc = "";
  for (const risk of ["easy", "hardcore"] as const) {
    const wins: boolean[][] = [];
    for (let i = 0; i < N; i++) { const s = seedFor(i), row: boolean[] = []; for (let k = 1; k <= 10; k++) row.push(R.roadSurvives(s, "mc", risk, k)); wins.push(row); }
    for (const k of [1, 3, 5, 10]) {
      const m = R.roadMultiplier(85, risk, k), p = R.roadClearChance(risk, k);
      const er = m * p, varr = m * m * p - er * er;
      let paid = 0;
      for (const row of wins) { let clear = true; for (let j = 0; j < k; j++) if (!row[j]) { clear = false; break; } if (clear) paid += m; }
      const z = Math.abs(paid / N - er) / Math.sqrt(varr / N);
      if (z > worstZ) { worstZ = z; desc = `${risk} k=${k}`; }
    }
  }
  ok("simulated return matches the ladder for each risk (|z| < 4.5)", worstZ < 4.5, `worst |z|=${worstZ.toFixed(2)} ${desc}`);
}

// ---- proof, recompute, tamper ----
function play(seed: string, risk: R.RoadRisk, stopAfter: number, rtp = 85) {
  const steps: R.RoadStep[] = [];
  let cleared = 0, end: R.RoadEnd = "cashout";
  for (let lane = 1; lane <= R.ROAD_LANES; lane++) {
    if (cleared >= stopAfter) break;
    const win = R.roadSurvives(seed, ID, risk, lane);
    steps.push({ lane, win });
    if (!win) { end = "loss"; break; }
    cleared = lane;
    if (lane === R.ROAD_LANES) end = "clear";
  }
  if (end === "cashout" && cleared === 0) end = "expired";
  return A.canonical({ risk, steps, cleared, end, multiplier: R.roadSettledMultiplier(rtp, risk, end, cleared) });
}
{
  let good = true, tamperCaught = true, n = 0, losses = 0, wins = 0;
  for (let i = 0; i < 400; i++) {
    const seed = seedFor(1000 + i), risk = R.ROAD_RISKS[i % 4]!, o: any = play(seed, risk, 1 + (i % 8));
    n++;
    if (o.end === "loss") losses++; else wins++;
    if (!R.recomputeRoadCross(seed, ID, 85, o)) good = false;
    const proof = A.signArcadeProof(seed, ID, "roadcross", o, 85);
    if (!A.verifyArcadeProof(proof, "roadcross", o) || !A.recomputeArcade("roadcross", seed, ID, 85, o)) good = false;
    // tamper 1: flip a roll   2: claim a higher multiplier   3: change the risk level   4: pretend the loss was a cash-out
    const t1 = JSON.parse(JSON.stringify(o)); t1.steps[0].win = !t1.steps[0].win;
    const t2 = { ...o, multiplier: o.multiplier + 1 };
    const t3 = { ...o, risk: R.ROAD_RISKS[(i + 1) % 4] };
    const t4 = { ...o, end: o.end === "loss" ? "cashout" : "loss" };
    // A tampered outcome must fail the seed recompute OR the signed proof (the proof covers the risk level and the ending too).
    for (const t of [t1, t2, t3, t4]) if (R.recomputeRoadCross(seed, ID, 85, t) && A.verifyArcadeProof(proof, "roadcross", t)) tamperCaught = false;
    if (A.verifyArcadeProof(proof, "roadcross", t2)) tamperCaught = false;
  }
  ok(`honest rounds verify: proof, seed rolls and payout (${n} rounds, ${losses} hits, ${wins} safe)`, good && losses > 0 && wins > 0);
  ok("tampered rounds (flipped roll, higher multiplier, other risk, wrong ending) are rejected", tamperCaught);
  ok("a step after a hit, a skipped lane and a missing risk are rejected", !R.recomputeRoadCross(seedFor(1), ID, 85, { risk: "easy", steps: [{ lane: 1, win: false }, { lane: 2, win: true }], cleared: 1, end: "loss", multiplier: 0 }) &&
    !R.recomputeRoadCross(seedFor(1), ID, 85, { risk: "easy", steps: [{ lane: 2, win: true }], cleared: 1, end: "cashout", multiplier: 1 }) &&
    !R.recomputeRoadCross(seedFor(1), ID, 85, { steps: [], cleared: 0, end: "expired", multiplier: 1 }));
}
ok("a refunded round (no lane crossed) settles at 1x, a hit at 0x", R.roadSettledMultiplier(85, "easy", "expired", 0) === 1 && R.roadSettledMultiplier(85, "easy", "loss", 4) === 0);
{
  const v: any = R.roadOpenView({ roundId: ID, bet: 10, rtp: 85, state: { seed: "SECRET", seedHash: "H", risk: "hard", lane: 2, steps: [{ lane: 1, win: true }, { lane: 2, win: true }] } });
  ok("open view never contains the seed, and shows the next lane's odds", !JSON.stringify(v).includes("SECRET") && v.next.lane === 3 && v.canCashout === true && v.game === "roadcross");
}

if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log("\nall road cross checks passed");
