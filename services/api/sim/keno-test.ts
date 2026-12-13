// Pure (no database) RTP + fairness checks for Keno with risk levels (20 numbers drawn from 1..40).
//   npm run test:keno
// 1) exact RTP of every paytable (3 risks x 10 pick counts x 6 RTP settings), 2) shape rules, 3) the seed-derived draw
// (uniform, independent of picks and risk, deterministic), 4) Monte Carlo RTP over 200k deterministic seeds,
// 5) proof + /games/verify recomputation, including tamper detection and old 10-draw rounds.
import { createHash } from "node:crypto";
import * as A from "../src/games/arcade.ts";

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
const RTPS = [50, 70, 85, 92, 96.67, 100];
const RISKS = A.KENO_RISKS;
const NS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// ---------------- constants + probabilities ----------------
ok("keno v2 draws 20 of 40", A.KENO_DRAWN_V2 === 20 && A.KENO_POOL === 40 && A.KENO_MAX_PICKS === 10);
ok("risk levels are classic / low / high", RISKS.length === 3 && RISKS.every((r) => A.isKenoRisk(r)) && !A.isKenoRisk("medium") && !A.isKenoRisk(undefined));
{
  let sumOk = true, meanOk = true;
  for (const n of NS) {
    let s = 0, mean = 0;
    for (let k = 0; k <= n; k++) { const p = A.kenoHitChanceV2(n, k); s += p; mean += k * p; }
    if (Math.abs(s - 1) > 1e-12) sumOk = false;
    if (Math.abs(mean - n / 2) > 1e-12) meanOk = false; // 20 of 40 drawn: expected hits = n / 2
  }
  ok("v2 hit chances sum to 1 and the mean hit count is n/2 (every pick count)", sumOk && meanOk);
}

// ---------------- exact RTP of every paytable ----------------
{
  let worstShort = 0, over = false, bad = "";
  for (const rtp of RTPS) for (const risk of RISKS) for (const n of NS) {
    const er = A.kenoExpectedReturnV2(rtp, n, risk);
    if (er > rtp / 100 + 1e-12) { over = true; bad = `${risk} n=${n} rtp=${rtp} er=${er}`; }
    worstShort = Math.max(worstShort, rtp / 100 - er);
  }
  ok("v2 expected return is never above the configured RTP (all risks, picks, RTP 50..100)", !over, bad);
  ok("v2 expected return is within 0.0101 of the configured RTP (cent rounding only)", worstShort <= 0.0101, `worst shortfall ${worstShort.toFixed(5)}`);
}
{
  let mono = true, cap = true, zeros = true, firstPay = true, bad = "";
  for (const rtp of RTPS) for (const risk of RISKS) for (const n of NS) {
    const t = A.kenoPaytableV2(rtp, n, risk);
    const min = A.kenoMinHitsV2(risk, n);
    for (let k = 1; k < t.length; k++) if (t[k]! < t[k - 1]!) { mono = false; bad = `${risk} n=${n} rtp=${rtp} k=${k}`; }
    if (t.some((m) => m < 0 || m > A.KENO_MAX_MULTIPLIER)) cap = false;
    for (let k = 0; k < min; k++) if (t[k] !== 0) zeros = false;
    if (!(t[min]! > 0)) firstPay = false;
  }
  ok("v2 more hits never pay less (all risks, picks, RTP)", mono, bad);
  ok("v2 multipliers are within 0 .. 1000x", cap);
  ok("v2 hit counts below the risk's minimum pay 0, the minimum itself pays", zeros && firstPay);
}
{
  let freqOrder = true, topOrder = true, same1 = true;
  for (const rtp of [85, 96.67]) for (const n of NS) {
    const pay = (r: A.KenoRisk) => A.kenoPaytableV2(rtp, n, r).reduce((s, m, k) => s + (m > 0 ? A.kenoHitChanceV2(n, k) : 0), 0);
    const top = (r: A.KenoRisk) => A.kenoPaytableV2(rtp, n, r)[n]!;
    if (n >= 3 && !(pay("low") >= pay("classic") && pay("classic") >= pay("high"))) freqOrder = false;
    if (n >= 3 && !(top("high") >= top("classic") && top("classic") >= top("low"))) topOrder = false;
    if (n === 1 && !(top("low") === top("classic") && top("classic") === top("high"))) same1 = false;
  }
  ok("v2 low pays most often, high pays least often (3+ picks)", freqOrder);
  ok("v2 high has the biggest top prize, low the smallest (3+ picks)", topOrder);
  ok("v2 with 1 pick every risk level is the same bet", same1);
}
{
  const t = A.kenoPaytableV2(85, 10, "classic");
  console.log("INFO classic 10 picks @85:", t.map((m, k) => `${k}:${m}`).join(" "));
  console.log("INFO low     10 picks @85:", A.kenoPaytableV2(85, 10, "low").map((m, k) => `${k}:${m}`).join(" "));
  console.log("INFO high    10 picks @85:", A.kenoPaytableV2(85, 10, "high").map((m, k) => `${k}:${m}`).join(" "));
}
ok("v2 paytable rejects bad picks / risk",
  (() => { try { A.kenoPaytableV2(85, 0, "classic"); return false; } catch { return true; } })() &&
  (() => { try { A.kenoPaytableV2(85, 11, "classic"); return false; } catch { return true; } })() &&
  (() => { try { A.kenoPaytableV2(85, 3, "medium" as any); return false; } catch { return true; } })());

// ---------------- the seed-derived draw ----------------
const seedFor = (i: number) => createHash("sha256").update(`keno-v2-test-${i}`).digest("hex");
{
  const seed = seedFor(0), id = "11111111-1111-4111-8111-111111111111";
  const a = A.kenoV2(85, [3, 1, 2], "classic", seed, id);
  const b = A.kenoV2(85, [40, 39, 38, 37, 36], "high", seed, id);
  const c = A.kenoV2(85, [3, 1, 2], "classic", seed, id);
  const d = A.kenoV2(85, [3, 1, 2], "classic", seed, "22222222-2222-4222-8222-222222222222");
  ok("v2 draw is 20 different sorted numbers from 1..40",
    a.detail.drawn.length === 20 && new Set(a.detail.drawn).size === 20 && a.detail.drawn.every((n, i, arr) => n >= 1 && n <= 40 && (i === 0 || arr[i - 1]! < n)));
  ok("v2 draw does not depend on the picks or the risk", JSON.stringify(a.detail.drawn) === JSON.stringify(b.detail.drawn));
  ok("v2 same seed + round = same result (deterministic)", JSON.stringify(a) === JSON.stringify(c));
  ok("v2 another round id gives another draw", JSON.stringify(a.detail.drawn) !== JSON.stringify(d.detail.drawn));
  ok("v2 hits are exactly the picks that were drawn; picks are returned sorted",
    JSON.stringify(a.detail.picks) === "[1,2,3]" && a.detail.hits.every((n) => a.detail.drawn.includes(n)) &&
    [1, 2, 3].filter((n) => a.detail.drawn.includes(n)).length === a.detail.hitCount);
  ok("v2 rejects invalid picks and risk",
    (() => { try { A.kenoV2(85, [1, 1], "classic", seed, id); return false; } catch { return true; } })() &&
    (() => { try { A.kenoV2(85, [41], "classic", seed, id); return false; } catch { return true; } })() &&
    (() => { try { A.kenoV2(85, [1], "wild" as any, seed, id); return false; } catch { return true; } })());
}

// ---------------- Monte Carlo over deterministic seeds ----------------
{
  const N = 200_000;
  const seen = new Array<number>(41).fill(0);
  const draws: number[][] = [];
  for (let i = 0; i < N; i++) {
    const r = A.kenoV2(85, [1], "classic", seedFor(i), "mc");
    draws.push(r.detail.drawn);
    for (const n of r.detail.drawn) seen[n]!++;
  }
  let worst = 0;
  for (let n = 1; n <= 40; n++) worst = Math.max(worst, Math.abs(seen[n]! / N - 0.5));
  ok(`v2 every number is drawn with probability 1/2 (max deviation ${worst.toFixed(4)} over ${N} rounds, limit 0.006)`, worst < 0.006);

  // hit-count distribution for the picks 1..n against the exact hypergeometric chances
  let distWorst = 0;
  for (const n of [3, 5, 10]) {
    const cnt = new Array<number>(n + 1).fill(0);
    for (const d of draws) cnt[d.filter((x) => x <= n).length]!++;
    for (let k = 0; k <= n; k++) distWorst = Math.max(distWorst, Math.abs(cnt[k]! / N - A.kenoHitChanceV2(n, k)));
  }
  ok(`v2 hit counts follow the exact chances (max deviation ${distWorst.toFixed(4)}, limit 0.006)`, distWorst < 0.006);

  // RTP: pay the same draws with every (risk, n) paytable, picks = 1..n. Tolerance = 4.5 standard errors from the exact variance.
  let rtpOk = true, worstZ = 0, worstDesc = "";
  for (const rtp of [85, 96.67]) for (const risk of RISKS) for (const n of NS) {
    const table = A.kenoPaytableV2(rtp, n, risk);
    const er = A.kenoExpectedReturnV2(rtp, n, risk);
    const varr = table.reduce((s, m, k) => s + m * m * A.kenoHitChanceV2(n, k), 0) - er * er;
    let paid = 0;
    for (const d of draws) paid += table[d.filter((x) => x <= n).length]!;
    const emp = paid / N, se = Math.sqrt(varr / N);
    const z = se > 0 ? Math.abs(emp - er) / se : 0;
    if (z > worstZ) { worstZ = z; worstDesc = `${risk} n=${n} rtp=${rtp} emp=${(emp * 100).toFixed(2)}% exact=${(er * 100).toFixed(2)}%`; }
    if (z > 4.5) rtpOk = false;
  }
  ok(`v2 Monte Carlo RTP matches the exact RTP for every risk / pick count (worst ${worstZ.toFixed(2)} sigma: ${worstDesc})`, rtpOk);

  // the full kenoV2() path (draw + paytable lookup) agrees with "draw, then look up the table"
  let pathOk = true;
  for (const risk of RISKS) for (const n of [2, 6, 10]) {
    const picks = Array.from({ length: n }, (_, i) => i + 1);
    for (let i = 0; i < 2000; i++) {
      const r = A.kenoV2(85, picks, risk, seedFor(i), "mc");
      if (r.multiplier !== A.kenoPaytableV2(85, n, risk)[draws[i]!.filter((x) => x <= n).length]) pathOk = false;
    }
  }
  ok("v2 kenoV2() pays exactly paytable[hits] for the seed's draw", pathOk);
}

// ---------------- proof + /games/verify recomputation ----------------
{
  const seed = seedFor(7), id = "33333333-3333-4333-8333-333333333333";
  for (const risk of RISKS) {
    const r = A.kenoV2(85, [5, 9, 12, 20, 33], risk, seed, id);
    const out = A.canonical(r.detail);
    const proof = A.signArcadeProof(seed, id, "keno", out, 85);
    ok(`v2 ${risk}: proof verifies after a jsonb round trip`, A.verifyArcadeProof(proof, "keno", jsonbRoundTrip(out)));
    ok(`v2 ${risk}: recompute accepts the real outcome (also after jsonb)`, A.recomputeArcade("keno", seed, id, 85, out) && A.recomputeArcade("keno", seed, id, 85, jsonbRoundTrip(out)));
    ok(`v2 ${risk}: proof rejects a tampered outcome`, !A.verifyArcadeProof(proof, "keno", { ...out, hitCount: out.hitCount + 1 }));
  }
  const r = A.kenoV2(85, [5, 9, 12, 20, 33], "high", seed, id), out = r.detail;
  ok("v2 recompute rejects a changed draw", !A.recomputeArcade("keno", seed, id, 85, { ...out, drawn: [...out.drawn.slice(1), out.drawn[0] === 40 ? 39 : 40].sort((a, b) => a - b) }));
  ok("v2 recompute rejects forged hits", !A.recomputeArcade("keno", seed, id, 85, { ...out, hits: out.hits.length ? [] : [out.picks[0]!], hitCount: out.hits.length ? 0 : 1 }));
  ok("v2 recompute rejects a forged multiplier", !A.recomputeArcade("keno", seed, id, 85, { ...out, multiplier: out.multiplier + 0.01 }));
  ok("v2 recompute rejects the wrong rtp (paytable was for another RTP)", out.multiplier === 0 || !A.recomputeArcade("keno", seed, id, 70, out));
  ok("v2 recompute rejects an unknown risk level", !A.recomputeArcade("keno", seed, id, 85, { ...out, risk: "wild" }));
  // swapping the risk label is caught whenever the two risk levels pay differently for this round
  let swapCaught = true;
  for (let i = 0; i < 300; i++) {
    const rr = A.kenoV2(85, [1, 2, 3, 4, 5, 6, 7, 8], "classic", seedFor(i), id);
    const high = A.kenoPaytableV2(85, 8, "high")[rr.detail.hitCount];
    if (high !== rr.multiplier && A.recomputeArcade("keno", seedFor(i), id, 85, { ...rr.detail, risk: "high" })) swapCaught = false;
  }
  ok("v2 recompute rejects a swapped risk level whenever the payout would differ", swapCaught);
}
{
  // Rounds played before risk levels existed carry no `risk`: they are still verified with the old 10-draw rules.
  const seed = seedFor(9), id = "44444444-4444-4444-8444-444444444444";
  const old = A.keno(85, [4, 8, 15, 16, 23, 30], seed, id);
  const out = A.canonical(old.detail);
  const proof = A.signArcadeProof(seed, id, "keno", out, 85);
  ok("old 10-draw round still verifies (proof + recompute)", out.drawn.length === 10 && A.verifyArcadeProof(proof, "keno", jsonbRoundTrip(out)) && A.recomputeArcade("keno", seed, id, 85, jsonbRoundTrip(out)));
  ok("old 10-draw round is rejected if its draw is changed", !A.recomputeArcade("keno", seed, id, 85, { ...out, drawn: [...out.drawn.slice(1), out.drawn[0] === 40 ? 39 : 40].sort((a: number, b: number) => a - b) }));
}

// ---------------- stored multiplier (what /games/verify compares with game_rounds.multiplier) ----------------
{
  let v2 = true, legacy = true;
  for (const rtp of [70, 85, 96.67]) for (const risk of RISKS) for (const n of NS) {
    const picks = Array.from({ length: n }, (_, i) => i + 1);
    for (let i = 0; i < 40; i++) {
      const r = A.kenoV2(rtp, picks, risk, seedFor(i), "sm");
      if (A.kenoStoredMultiplier(rtp, r.detail) !== r.multiplier) v2 = false;
      const o = A.keno(rtp, picks, seedFor(i), "sm");
      if (A.kenoStoredMultiplier(rtp, o.detail) !== o.multiplier) legacy = false;
    }
  }
  ok("stored multiplier = the multiplier kenoV2() paid (all risks, picks, RTPs)", v2);
  ok("stored multiplier = the multiplier of an old 10-draw round", legacy);
  ok("stored multiplier is null for a malformed outcome", A.kenoStoredMultiplier(85, {}) === null &&
    A.kenoStoredMultiplier(85, { picks: [1, 2], risk: "wild", hitCount: 1 }) === null &&
    A.kenoStoredMultiplier(85, { picks: [1, 2], risk: "low", hitCount: 7 }) === null);
  ok("stored multiplier follows the RTP the round was played under", (() => {
    const q: any = { picks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], risk: "classic", hitCount: 10 };
    return A.kenoStoredMultiplier(70, q) !== A.kenoStoredMultiplier(96.67, q);
  })());
}

console.log(fails ? `\n${fails} keno check(s) FAILED` : "\nall keno checks passed");
process.exit(fails ? 1 : 0);
