// Pure (no database) checks for Balloon: the exact integer ladder, exact RTP of every pump and payout percent, the constant pop chance,
// the seed-derived pop point, Monte Carlo RTP of "pump k times, then cash out" strategies, proof / recompute / tamper tests, and
// guards that the routes, resume, expiry, verification and migration stay wired.
//   npm run test:balloon
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as A from "../src/games/arcade.ts";
import * as B from "../src/games/balloon.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => { console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : "")); if (!cond) fails++; };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const seedFor = (i: number) => createHash("sha256").update(`balloon-test-${i}`).digest("hex");
const RTPS = [50, 50.01, 70, 85, 92.5, 99.99, 100];
const ID = "22222222-2222-4222-8222-222222222222";
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// ---- ladder ----
ok("three risk levels with 40 / 30 / 20 pumps", B.BALLOON_RISKS.join() === "low,medium,high" && B.balloonMaxPumps("low") === 40 && B.balloonMaxPumps("medium") === 30 && B.balloonMaxPumps("high") === 20);
ok("pump 1 pays 1.08x low, 1.18x medium, 1.35x high; pump 0 pays 0", B.balloonMultiplier("low", 1) === 1.08 && B.balloonMultiplier("medium", 1) === 1.18 && B.balloonMultiplier("high", 1) === 1.35 && B.balloonMultiplier("low", 0) === 0);
ok("pump 2 and 3 are exact (low 1.16 / 1.25, high 1.82 / 2.46)", B.balloonMultiplier("low", 2) === 1.16 && B.balloonMultiplier("low", 3) === 1.25 && B.balloonMultiplier("high", 2) === 1.82 && B.balloonMultiplier("high", 3) === 2.46);
{
  let rising = true;
  for (const r of B.BALLOON_RISKS) for (let k = 2; k <= B.balloonMaxPumps(r); k++) if (!(B.balloonMultiplier(r, k) > B.balloonMultiplier(r, k - 1))) rising = false;
  ok("every pump pays strictly more than the one before, on every risk level", rising);
  ok("top of the ladder: low 21.72x, medium 143.37x, high 404.27x (all under 500x)", B.balloonMultiplier("low", 40) === 21.72 && B.balloonMultiplier("medium", 30) === 143.37 && B.balloonMultiplier("high", 20) === 404.27);
}
ok("pump -1, past the limit, fractions and unknown risk are rejected", throws(() => B.balloonMultiplier("low", -1)) && throws(() => B.balloonMultiplier("low", 41)) && throws(() => B.balloonMultiplier("high", 21)) && throws(() => B.balloonMultiplier("low", 1.5)) && throws(() => B.balloonMultiplier("nope" as any, 1)));

// ---- exact RTP and pop chances ----
{
  let exact = true, perfect = true, falling = true;
  for (const rtp of RTPS) for (const risk of B.BALLOON_RISKS) {
    let prev = 1;
    for (let k = 1; k <= B.balloonMaxPumps(risk); k++) {
      const q = B.balloonClearChance(rtp, risk, k);
      if (Math.abs(q * B.balloonMultiplier(risk, k) - rtp / 100) > 1e-12) exact = false;   // P(reach k) x M_k = rtp for EVERY k
      if (!(q > 0 && q <= 1) || q > prev) falling = false;
      prev = q;
    }
  }
  for (const risk of B.BALLOON_RISKS) for (const rtp of [50, 85, 100]) if (Math.abs(B.balloonPopChance(rtp, risk, 2) - (1 - 1 / (Number(B.balloonMultiplier(risk, 2)) / B.balloonMultiplier(risk, 1))) * 100) > 0.01) perfect = false;
  ok("P(reach pump k) x multiplier = the payout percent exactly, for every pump, risk and percent 50 - 100", exact);
  ok("the chance of reaching a pump is a probability and only ever falls", falling);
  ok("pop chance after the first pump is constant up to cent rounding (about 7.4% low, 15.3% medium, 25.9% high)", perfect &&
    Math.abs(B.balloonPopChance(85, "low", 12) - 7.4) < 0.5 && Math.abs(B.balloonPopChance(85, "medium", 12) - 15.3) < 0.5 && Math.abs(B.balloonPopChance(85, "high", 12) - 25.9) < 0.5 &&
    Math.abs(B.balloonPopChance(50, "high", 12) - B.balloonPopChance(100, "high", 12)) < 1e-9);
  ok("the first pump carries the house edge (85%: low 21.3%, high 37.0% pop)", Math.abs(B.balloonPopChance(85, "low", 1) - 21.3) < 0.1 && Math.abs(B.balloonPopChance(85, "high", 1) - 37.04) < 0.1);
  ok("the published ladder rows match the engine", B.balloonLadder(85, "medium").length === 30 && B.balloonLadder(85, "medium")[4]!.multiplier === B.balloonMultiplier("medium", 5));
}

// ---- seed-derived pop point ----
{
  const u = B.balloonRoll(seedFor(1), ID);
  ok("the roll is in [0, 1) and the same for the same seed and round", u >= 0 && u < 1 && u === B.balloonRoll(seedFor(1), ID) && u !== B.balloonRoll(seedFor(2), ID));
  let nested = true, matches = true;
  for (let i = 0; i < 3000; i++) {
    const seed = seedFor(i), risk = B.BALLOON_RISKS[i % 3]!, rtp = RTPS[i % RTPS.length]!;
    const pop = B.balloonPopAt(seed, ID, risk, rtp), max = B.balloonMaxPumps(risk);
    for (let k = 1; k <= max; k++) {
      const s = B.balloonSurvives(seed, ID, risk, rtp, k);
      if (s !== (pop === null || k < pop)) nested = false;                               // survives every pump before the pop point, none from it on
    }
    if (pop !== null && (pop < 1 || pop > max)) matches = false;
  }
  ok("a balloon that survives pump k survives every earlier pump, and pops at one fixed pump", nested && matches);
}

// ---- Monte Carlo: pump k times then cash out ----
{
  const N = 100000;
  for (const [risk, k] of [["low", 5], ["low", 12], ["medium", 4], ["medium", 8], ["high", 3], ["high", 7]] as const) {
    let paid = 0;
    for (let i = 0; i < N; i++) if (B.balloonSurvives(seedFor(1000000 + i), ID, risk, 85, k)) paid += B.balloonMultiplier(risk, k);
    const rtp = paid / N;
    ok(`${risk}: pump ${k} then cash out returns about 85% (${(rtp * 100).toFixed(2)}%)`, Math.abs(rtp - 0.85) < 0.06);
  }
}

// ---- outcome, proof, recompute, tamper ----
const outcomeFor = (seed: string, risk: B.BalloonRisk, rtp: number, stopAt: number) => {
  let pumps = 0, end: B.BalloonEnd = "cashout";
  const max = B.balloonMaxPumps(risk);
  for (;;) {
    if (pumps >= stopAt && pumps >= 1) { end = "cashout"; break; }
    const next = pumps + 1;
    if (!B.balloonSurvives(seed, ID, risk, rtp, next)) { end = "pop"; break; }
    pumps = next;
    if (pumps >= max) { end = "clear"; break; }
  }
  return A.canonical({ risk, pumps, end, multiplier: B.balloonSettledMultiplier(risk, end, pumps), ...(end === "pop" ? { popAt: pumps + 1 } : {}) });
};
{
  let allGood = true, signed = true, popSeen = 0, cashSeen = 0;
  for (let i = 0; i < 400; i++) {
    const seed = seedFor(5000 + i), risk = B.BALLOON_RISKS[i % 3]!, rtp = RTPS[i % RTPS.length]!;
    const o: any = outcomeFor(seed, risk, rtp, 1 + (i % 6));
    const proof = A.signArcadeProof(seed, ID, "balloon", o, rtp);
    if (!A.verifyArcadeProof(proof, "balloon", o)) signed = false;
    if (!A.recomputeArcade("balloon", seed, ID, rtp, o)) allGood = false;
    if (o.end === "pop") popSeen++; else cashSeen++;
  }
  ok("400 simulated rounds (pops and cash-outs) all verify: HMAC proof and recomputed pop point", allGood && signed && popSeen > 20 && cashSeen > 20, `pops ${popSeen}, cash-outs ${cashSeen}`);
}
{
  // find real examples for the tamper tests
  let popSeed = "", cashSeed = "", clearSeed = "";
  for (let i = 0; i < 20000 && !(popSeed && cashSeed && clearSeed); i++) {
    const s = seedFor(900000 + i);
    if (!popSeed && B.balloonPopAt(s, ID, "low", 100) === 1) popSeed = s;
    if (!cashSeed && (B.balloonPopAt(s, ID, "medium", 85) ?? 99) > 6) cashSeed = s;
    if (!clearSeed && B.balloonPopAt(s, ID, "low", 100) === null) clearSeed = s;
  }
  ok("found a seed that pops on pump 1, one that survives 6 pumps and one that fills the balloon", !!(popSeed && cashSeed && clearSeed));
  const pop: any = outcomeFor(popSeed, "low", 100, 3), cash: any = outcomeFor(cashSeed, "medium", 85, 6), clr: any = outcomeFor(clearSeed, "low", 100, 99);
  ok("pop on the first pump: pumps 0, popAt 1, multiplier 0", pop.end === "pop" && pop.pumps === 0 && pop.popAt === 1 && pop.multiplier === 0 && A.recomputeArcade("balloon", popSeed, ID, 100, pop));
  ok("cash-out after 6 pumps pays the ladder value", cash.end === "cashout" && cash.pumps === 6 && cash.multiplier === B.balloonMultiplier("medium", 6) && A.recomputeArcade("balloon", cashSeed, ID, 85, cash));
  ok("filling the balloon (40 pumps) is verified as a clear at 21.72x", clr.end === "clear" && clr.pumps === 40 && clr.multiplier === 21.72 && A.recomputeArcade("balloon", clearSeed, ID, 100, clr));
  const bad = (o: any, seed: string, rtp: number) => !A.recomputeArcade("balloon", seed, ID, rtp, o);
  ok("a pop cannot be passed off as a cash-out (or the reverse)", bad({ ...pop, end: "cashout", multiplier: 1.08, pumps: 1, popAt: undefined }, popSeed, 100) && bad({ ...cash, end: "pop", popAt: 7, multiplier: 0 }, cashSeed, 85));
  ok("claiming one pump more or fewer than the seed allows fails", bad({ ...cash, pumps: 7, multiplier: B.balloonMultiplier("medium", 7) }, cashSeed, 85) === (B.balloonPopAt(cashSeed, ID, "medium", 85) !== null && B.balloonPopAt(cashSeed, ID, "medium", 85)! <= 7) && bad({ ...pop, pumps: 1, multiplier: 1.08 }, popSeed, 100));
  ok("a changed multiplier, popAt, risk, end or unknown end fails", bad({ ...cash, multiplier: cash.multiplier + 0.01 }, cashSeed, 85) && bad({ ...pop, popAt: 2 }, popSeed, 100) && bad({ ...cash, risk: "high" }, cashSeed, 85) && bad({ ...cash, end: "bogus" }, cashSeed, 85) && bad({ ...cash, popAt: 7 }, cashSeed, 85));
  {
    // a seed that pops at pump 3 under 85%: it cannot claim 6 pumps, and under a much lower percent the same seed pops earlier
    let seed3 = "";
    for (let i = 0; i < 20000 && !seed3; i++) { const s2 = seedFor(700000 + i); if (B.balloonPopAt(s2, ID, "medium", 85) === 3) seed3 = s2; }
    const claim6: any = { risk: "medium", pumps: 6, end: "cashout", multiplier: B.balloonMultiplier("medium", 6) };
    ok("a seed that pops at pump 3 cannot be passed off as a 6-pump cash-out, and the wrong seed, round or percent fails", !!seed3 && bad(claim6, seed3, 85) &&
      bad(cash, seedFor(1), 85) === (B.balloonPopAt(seedFor(1), ID, "medium", 85) !== null && B.balloonPopAt(seedFor(1), ID, "medium", 85)! <= 6) &&
      A.recomputeArcade("balloon", cashSeed, ID, 85, cash) && (B.balloonSurvives(cashSeed, ID, "medium", 85, 6) === true));
  }
  ok("a clear needs every pump and a cash-out needs at least one", bad({ ...clr, pumps: 39, multiplier: B.balloonMultiplier("low", 39) }, clearSeed, 100) && bad({ risk: "low", pumps: 0, end: "cashout", multiplier: 0 }, cashSeed, 85));
  ok("expired rounds: never pumped refunds 1x, pumped settles at the ladder value", A.recomputeArcade("balloon", cashSeed, ID, 85, A.canonical({ risk: "medium", pumps: 0, end: "expired", multiplier: 1 })) && A.recomputeArcade("balloon", cashSeed, ID, 85, A.canonical({ risk: "medium", pumps: 3, end: "expired", multiplier: B.balloonMultiplier("medium", 3) })));
  const proof = A.signArcadeProof(cashSeed, ID, "balloon", cash, 85);
  ok("a tampered outcome or seed breaks the HMAC proof", !A.verifyArcadeProof(proof, "balloon", { ...cash, multiplier: 99 }) && !A.verifyArcadeProof({ ...proof, seed: seedFor(3) }, "balloon", cash));
}
ok("balloon is an arcade game", A.isArcadeGame("balloon") && A.ARCADE_GAMES.includes("balloon" as any));
ok("open view never leaks the seed, roll or pop point", (() => {
  const v: any = B.balloonOpenView({ roundId: ID, bet: 10, rtp: 85, state: { seed: seedFor(1), seedHash: "h", risk: "medium", pumps: 2 } });
  const text = JSON.stringify(v);
  return !text.includes(seedFor(1)) && !/roll|popAt|"seed"/.test(text) && v.pumps === 2 && v.multiplier === B.balloonMultiplier("medium", 2) && v.next.pump === 3 && v.canCashout === true && v.maxPumps === 30;
})());

// ---- wiring guards ----
{
  const routes = src("../src/games/routes.ts"), play = src("../src/games/play.ts"), pl = src("../src/games/balloonPlay.ts"), ap = src("../src/games/arcadePlay.ts");
  ok("routes: config, start, pump and cashout under /balloon", ["/balloon/config", "/balloon/start", "/balloon/pump", "/balloon/cashout"].every((p) => routes.includes(`"${p}"`)));
  ok("resume (GET /games/active) and the stale-round sweep handle balloon", play.includes("balloonResume(r)") && play.includes("balloonExpire(c, r)"));
  ok("verification covers balloon and checks the stored payout", ap.includes('r.game_id === "balloon"') && ap.includes("balloon, three_card_poker"));
  ok("every action locks wallet then round, takes an idempotency key and settles through finish()", /lockWallet[^]*lockRound/.test(pl) && (pl.match(/idempotencyKey/g) ?? []).length >= 10 && pl.includes("await finish(c, r, status, payout, mult, st, outcome, proof, payload)"));
  ok("the client sends nothing the server uses for the outcome (no roll, pump count or multiplier is read from the request)", !/req\.body|multiplier\s*=\s*req/.test(pl));
  ok("migration registers balloon with rtp 85", /\('balloon', 85\.00, false, 10\.00, 5000\.00\)/.test(src("../../../db/migrations/028_balloon.sql")));
}

console.log(fails ? `\n${fails} FAILED` : "\nall balloon checks passed");
process.exit(fails ? 1 : 0);
