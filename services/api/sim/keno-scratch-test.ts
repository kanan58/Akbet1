// Pure (no database) checks for Keno and Scratch: exact RTP of every paytable, Monte Carlo RTP through the real draw
// functions, card layout rules, HMAC proofs that survive a PostgreSQL jsonb round trip, and seed re-computation.
//   npm run test:keno-scratch
import { randomUUID } from "node:crypto";
import * as A from "../src/games/arcade.ts";
import { createRoundSeed, verifyRoundProof } from "../src/games/engine.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
  if (!cond) fails++;
};
const jsonbRoundTrip = <T>(v: T): T => {
  const reorder = (x: any): any =>
    Array.isArray(x) ? x.map(reorder)
    : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort((a, b) => b.length - a.length || (a < b ? 1 : -1)).map((k) => [k, reorder(x[k])]))
    : x;
  return JSON.parse(JSON.stringify(reorder(v)));
};
const rnd = (n: number) => Math.floor(Math.random() * n);

// ---------------- Keno: maths ----------------
for (let n = 1; n <= 10; n++) {
  let s = 0;
  for (let h = 0; h <= n; h++) s += A.kenoProb(n, h);
  ok(`keno hit probabilities sum to 1 (${n} picks)`, Math.abs(s - 1) < 1e-12);
}
ok("keno P(1 of 1) = 10/40", Math.abs(A.kenoProb(1, 1) - 0.25) < 1e-12);
{
  let worst = 0, allOk = true, capOk = true, payOk = true;
  for (const rtp of [50, 70, 85, 96.67, 100]) {
    for (let n = 1; n <= 10; n++) {
      const t = A.kenoTable(rtp, n);
      const ev = A.kenoExpectedReturn(rtp, n);
      // never above the RTP, and within one cent per paying tier below it
      if (ev > rtp / 100 + 1e-9 || ev < rtp / 100 - 0.01 * (n + 1) * 0.5) { allOk = false; console.log("  ev", rtp, n, ev); }
      worst = Math.max(worst, rtp / 100 - ev);
      if (t.length !== n + 1 || t.some((m) => m > A.KENO_CAP || m < 0)) capOk = false;
      if (rtp >= 70 && t.some((m) => m > 0 && m < 1.1)) payOk = false;
    }
  }
  ok("keno paytable returns the RTP (never above, at most ~1 cent of flooring below) for every pick count", allOk, `worst gap ${worst.toFixed(5)}`);
  ok("keno multipliers are 0..1000 and the table has picks+1 entries", capOk);
  ok("keno every paying tier pays at least 1.10x at RTP >= 70", payOk);
  const t10 = A.kenoTable(85, 10);
  ok("keno 10 picks: 0-4 hits pay nothing, 5+ pay", t10.slice(0, 5).every((m) => m === 0) && t10.slice(5).every((m) => m > 0));
  ok("keno multiplier rises with hits", t10.slice(5).every((m, i, a) => i === 0 || m > a[i - 1]!));
  let mono = true;
  for (const rtp of [50, 70, 85, 96.67, 100]) for (let n = 1; n <= 10; n++) {
    const pay = A.kenoTable(rtp, n).filter((m) => m > 0);
    if (!pay.every((m, i) => i === 0 || m > pay[i - 1]!)) { mono = false; console.log("  not rising", rtp, n, pay.join(" ")); }
  }
  ok("keno multipliers rise strictly with hits for every RTP 50-100 and pick count", mono);
  ok("keno top tier is held at the cap", t10[10] === A.KENO_CAP);
  console.log("  85% table, 5 picks:", A.kenoTable(85, 5).join(" "), "| 10 picks:", t10.join(" "));
}
{
  let threw = 0;
  for (const bad of [[], [0], [41], [1, 1], [1.5], Array.from({ length: 11 }, (_, i) => i + 1), ["3" as any]]) {
    try { A.keno(85, bad as any, createRoundSeed().seed, randomUUID()); } catch { threw++; }
  }
  ok("keno rejects bad picks (empty, 0, 41, duplicate, fraction, 11 picks, string)", threw === 7);
}
{
  const seed = createRoundSeed().seed, id = randomUUID();
  const a = A.keno(85, [5, 3, 9], seed, id), b = A.keno(85, [9, 5, 3], seed, id);
  ok("keno is deterministic and ignores pick order", JSON.stringify(a) === JSON.stringify(b));
  ok("keno draws 10 different numbers from 1-40, sorted", a.detail.draw.length === 10 && new Set(a.detail.draw).size === 10 && a.detail.draw.every((x, i, r) => x >= 1 && x <= 40 && (i === 0 || x > r[i - 1]!)));
  ok("keno hits are exactly the picks that were drawn", a.detail.hits.every((h) => a.detail.draw.includes(h) && [3, 5, 9].includes(h)) && a.detail.hitCount === a.detail.hits.length);
}
{
  // Monte Carlo through the real function: drawn numbers are uniform and the return matches the RTP
  const N = 400_000;
  for (const picks of [[7], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]]) {
    let ret = 0;
    const seed = createRoundSeed().seed;
    for (let i = 0; i < N; i++) ret += A.keno(85, picks, seed, "mc" + i).multiplier;
    const p = A.kenoProb(picks.length, picks.length); // rare top tier dominates the variance
    const ev = A.kenoExpectedReturn(85, picks.length);
    // generous 6-sigma bound on the table's own variance
    const t = A.kenoTable(85, picks.length);
    let v = 0;
    for (let h = 0; h < t.length; h++) v += A.kenoProb(picks.length, h) * t[h]! * t[h]!;
    const sigma = Math.sqrt(Math.max(v - ev * ev, 0) / N);
    ok(`keno Monte Carlo RTP, ${picks.length} picks`, Math.abs(ret / N - ev) <= 6 * sigma + 1e-9, `got ${(ret / N).toFixed(4)} want ${ev.toFixed(4)} (top tier 1 in ${Math.round(1 / p)})`);
  }
  const cnt = new Array(41).fill(0);
  const seed = createRoundSeed().seed;
  for (let i = 0; i < 100_000; i++) for (const n of A.kenoDraw(seed, "u" + i)) cnt[n]++;
  const exp = (100_000 * 10) / 40;
  ok("keno every number is drawn equally often (within 3%)", cnt.slice(1).every((c) => Math.abs(c - exp) / exp < 0.03));
}

// ---------------- Scratch: maths ----------------
{
  const pTotal = A.scratchTable(85).reduce((s, t) => s + t.p, 0);
  ok("scratch win chance is below 100%", pTotal > 0 && pTotal < 1, `${(pTotal * 100).toFixed(2)}%`);
  for (const rtp of [70, 85, 96.67, 100]) {
    const ev = A.scratchExpectedReturn(rtp);
    ok(`scratch table returns the RTP (rtp ${rtp})`, ev <= rtp / 100 + 1e-9 && ev >= rtp / 100 - 0.01 * pTotal - 1e-9, `ev ${ev.toFixed(5)}`);
  }
  const t = A.scratchTable(85);
  ok("scratch multipliers rise with the symbol and every win pays at least 1.10x", t.every((x, i) => x.multiplier >= 1.1 && (i === 0 || x.multiplier > t[i - 1]!.multiplier)));
  console.log("  85% prizes:", t.map((x) => x.multiplier + "x").join(" "));
  ok("scratch tier thresholds follow the probabilities", A.scratchTier(0) === 0 && A.scratchTier(0.1799) === 0 && A.scratchTier(0.1801) === 1 && A.scratchTier(0.9999) === null);
}
{
  // layout rules over many real cards
  let bad = 0, wins = 0;
  const seed = createRoundSeed().seed;
  const N = 200_000;
  let ret = 0;
  for (let i = 0; i < N; i++) {
    const r = A.scratch(85, seed, "c" + i);
    const g = r.detail.grid;
    const c = new Array(6).fill(0);
    for (const s of g) c[s]++;
    const threes = c.filter((x) => x >= 3).length;
    const exact = r.detail.win ? threes === 1 && c[r.detail.symbol!] === 3 : threes === 0;
    if (g.length !== 9 || g.some((s) => s < 0 || s > 5) || !exact || c.some((x) => x > 3)) bad++;
    if (r.detail.win) wins++;
    ret += r.multiplier;
  }
  ok("scratch cards always have 9 cells, one prize or none, never a second triple", bad === 0, `${bad} bad`);
  const ev = A.scratchExpectedReturn(85), t = A.scratchTable(85);
  let v = 0;
  for (const x of t) v += x.p * x.multiplier * x.multiplier;
  const sigma = Math.sqrt((v - ev * ev) / N);
  ok("scratch Monte Carlo RTP", Math.abs(ret / N - ev) <= 6 * sigma, `got ${(ret / N).toFixed(4)} want ${ev.toFixed(4)}`);
  const pw = t.reduce((s, x) => s + x.p, 0);
  ok("scratch win frequency matches the table", Math.abs(wins / N - pw) < 6 * Math.sqrt((pw * (1 - pw)) / N), `${(wins / N * 100).toFixed(2)}% vs ${(pw * 100).toFixed(2)}%`);
  const a = A.scratch(85, "s", "r"), b = A.scratch(85, "s", "r");
  ok("scratch is deterministic for a seed + round id", JSON.stringify(a) === JSON.stringify(b));
}

// ---------------- Proofs + recompute ----------------
{
  const rtp = 85;
  const seed = createRoundSeed().seed, id = randomUUID();
  const k = A.keno(rtp, [4, 8, 15, 16, 23], seed, id);
  const ko = A.canonical(k.detail);
  const kp = A.signArcadeProof(seed, id, "keno", ko, rtp);
  ok("keno proof verifies after a jsonb round trip", A.verifyArcadeProof(kp, "keno", jsonbRoundTrip(ko)));
  ok("keno proof verifies the seed commitment", kp.seedHash.length === 64 && verifyRoundProof(kp, "keno", ko));
  ok("keno recompute accepts the real round", A.recomputeArcade("keno", seed, id, rtp, jsonbRoundTrip(ko)));
  const f1 = jsonbRoundTrip(ko) as any; f1.draw[0] = f1.draw[0] === 1 ? 2 : f1.draw[0] - 1;
  ok("keno recompute rejects a changed draw", !A.recomputeArcade("keno", seed, id, rtp, f1));
  const f2 = jsonbRoundTrip(ko) as any; f2.multiplier = f2.multiplier + 1;
  ok("keno recompute rejects a changed multiplier", !A.recomputeArcade("keno", seed, id, rtp, f2));
  ok("keno proof rejects a changed outcome", !A.verifyArcadeProof(kp, "keno", { ...(jsonbRoundTrip(ko) as any), hitCount: 99 }));
  ok("keno proof does not verify as another game", !A.verifyArcadeProof(kp, "scratch", ko));
  ok("keno recompute rejects garbage", !A.recomputeArcade("keno", seed, id, rtp, {}));
  ok("keno recompute fails when the RTP used differs", k.multiplier === 0 || !A.recomputeArcade("keno", seed, id, 60, jsonbRoundTrip(ko)));

  // find a winning scratch card so the forgery checks are meaningful
  let sid = randomUUID(), sseed = createRoundSeed().seed, s = A.scratch(rtp, sseed, sid);
  for (let i = 0; i < 5000 && !s.detail.win; i++) { sid = randomUUID(); sseed = createRoundSeed().seed; s = A.scratch(rtp, sseed, sid); }
  ok("found a winning scratch card for the forgery checks", s.detail.win);
  const so = A.canonical(s.detail);
  const sp = A.signArcadeProof(sseed, sid, "scratch", so, rtp);
  ok("scratch proof verifies after a jsonb round trip", A.verifyArcadeProof(sp, "scratch", jsonbRoundTrip(so)));
  ok("scratch recompute accepts the real round", A.recomputeArcade("scratch", sseed, sid, rtp, jsonbRoundTrip(so)));
  const g1 = jsonbRoundTrip(so) as any; g1.grid = [...g1.grid].reverse(); const same = JSON.stringify(g1.grid) === JSON.stringify((so as any).grid);
  ok("scratch recompute rejects a rearranged card", same || !A.recomputeArcade("scratch", sseed, sid, rtp, g1));
  const g2 = jsonbRoundTrip(so) as any; g2.multiplier = g2.multiplier * 2;
  ok("scratch recompute rejects a bigger prize", !A.recomputeArcade("scratch", sseed, sid, rtp, g2));
  const g3 = jsonbRoundTrip(so) as any; g3.win = false; g3.symbol = null; g3.multiplier = 0;
  ok("scratch recompute rejects a win turned into a loss", !A.recomputeArcade("scratch", sseed, sid, rtp, g3));
}
ok("keno and scratch are registered arcade games", A.isArcadeGame("keno") && A.isArcadeGame("scratch") && !A.isArcadeGame("tower"));

console.log(fails ? `\n${fails} FAILED` : "\nall keno + scratch checks passed");
process.exit(fails ? 1 : 0);
