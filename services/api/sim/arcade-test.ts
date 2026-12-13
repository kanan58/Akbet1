// Pure (no database) checks for Mines seeding, Limbo, Hi-Lo and Rock Paper Scissors:
// exact RTP maths, Monte Carlo RTP, HMAC proofs that survive a PostgreSQL jsonb round trip, and seed re-computation.
//   npm run test:arcade
import { randomUUID } from "node:crypto";
import * as A from "../src/games/arcade.ts";
import { createRoundSeed, signRoundProof, verifyRoundProof, minesMultiplier, minesSurviveProb } from "../src/games/engine.ts";
import { createRng } from "../src/games/fair.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
  if (!cond) fails++;
};
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
// What PostgreSQL jsonb does to an object: keys come back in a different order.
const jsonbRoundTrip = <T>(v: T): T => {
  const reorder = (x: any): any =>
    Array.isArray(x) ? x.map(reorder)
    : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort((a, b) => b.length - a.length || (a < b ? 1 : -1)).map((k) => [k, reorder(x[k])]))
    : x;
  return JSON.parse(JSON.stringify(reorder(v)));
};
const U = () => createRng(createRoundSeed().seed, "mc", 0); // uniform source for Monte Carlo

// ---------------- Limbo ----------------
for (const rtp of [85, 96.67, 100]) {
  ok(`limbo roll never below 1.00 (rtp ${rtp})`, A.limboRoll(rtp, 0) >= 1 && A.limboRoll(rtp, 0.999999999) <= 100000);
}
ok("limbo target validation accepts 1.10 / 100 / 2.35", A.isLimboTarget(1.1) && A.isLimboTarget(100) && A.isLimboTarget(2.35));
ok("limbo target validation rejects 1.09 / 100.01 / 2.345 / NaN / string",
  !A.isLimboTarget(1.09) && !A.isLimboTarget(100.01) && !A.isLimboTarget(2.345) && !A.isLimboTarget(NaN) && !A.isLimboTarget("2" as any));
{
  // Exact: P(roll >= t) = rtp/t on the cent grid. Walk the u-threshold: roll >= t  <=>  u >= 1 - rtp/(100 t).
  const rtp = 85;
  let exact = true;
  for (const t of [1.1, 1.5, 2, 3.33, 10, 50, 100]) {
    const uMin = 1 - rtp / 100 / t;
    const justBelow = A.limboRoll(rtp, Math.max(0, uMin - 1e-9));
    const atEdge = A.limboRoll(rtp, Math.min(0.999999999, uMin + 1e-9));
    if (!(Math.round(justBelow * 100) < Math.round(t * 100) && Math.round(atEdge * 100) >= Math.round(t * 100))) exact = false;
  }
  ok("limbo win threshold is exactly rtp/target for every sampled target", exact);
}
{
  const rtp = 85, N = 1_500_000;
  for (const t of [1.1, 2, 10, 100]) {
    const r = U();
    let ret = 0;
    for (let i = 0; i < N; i++) if (Math.round(A.limboRoll(rtp, r.next()) * 100) >= Math.round(t * 100)) ret += t;
    const p = rtp / 100 / t, sigma = (t * Math.sqrt(p * (1 - p))) / Math.sqrt(N);
    ok(`limbo Monte Carlo RTP at ${t}x`, near(ret / N, rtp / 100, 5 * sigma), `got ${(ret / N).toFixed(4)} want 0.8500`);
  }
}
{
  const seed = createRoundSeed().seed, id = randomUUID();
  const a = A.limbo(85, 2, seed, id), b = A.limbo(85, 2, seed, id);
  ok("limbo is deterministic for a seed + round id", JSON.stringify(a) === JSON.stringify(b));
  let threw = false;
  try { A.limbo(85, 1.05, seed, id); } catch { threw = true; }
  ok("limbo rejects an out-of-range target", threw);
}

// ---------------- Rock Paper Scissors ----------------
ok("rps pays 1.90x at the default 96.67 RTP", A.rpsWinMultiplier(96.67) === 1.9);
ok("rps win multiplier never below 1.10x", A.rpsWinMultiplier(50) === 1.1);
{
  const rtp = 96.67, w = A.rpsWinMultiplier(rtp);
  ok("rps exact RTP = (win + tie) / 3", near((w + 1) / 3, rtp / 100, 0.0005), `got ${((w + 1) / 3).toFixed(4)}`);
  const N = 300_000, counts: Record<string, number> = { win: 0, tie: 0, loss: 0 };
  let ret = 0;
  const pickCount: Record<string, number> = { rock: 0, paper: 0, scissors: 0 };
  for (let i = 0; i < N; i++) {
    const out = A.rps(rtp, A.RPS_PICKS[i % 3]!, createRoundSeed().seed, "x");
    counts[(out.detail as any).result]!++;
    pickCount[(out.detail as any).house]!++;
    ret += out.multiplier;
  }
  ok("rps outcomes are ~1/3 each", Object.values(counts).every((c) => near(c / N, 1 / 3, 0.01)));
  ok("rps house pick is uniform", Object.values(pickCount).every((c) => near(c / N, 1 / 3, 0.01)));
  ok("rps Monte Carlo RTP", near(ret / N, 0.9667, 0.012), `got ${(ret / N).toFixed(4)}`);
}
{
  const beats = [["rock", "scissors"], ["paper", "rock"], ["scissors", "paper"]] as const;
  let rules = true;
  for (let i = 0; i < 400; i++) {
    const seed = createRoundSeed().seed;
    for (const [pick, loser] of beats) {
      const o = A.rps(96.67, pick, seed, "r").detail as any;
      const expect = o.house === pick ? "tie" : o.house === loser ? "win" : "loss";
      if (o.result !== expect) rules = false;
    }
  }
  ok("rps rules: rock>scissors, paper>rock, scissors>paper, same = tie", rules);
}

// ---------------- Hi-Lo ----------------
ok("hilo ways: Ace higher=12 lower=0, King higher=0 lower=12, any rank equal=1",
  A.hiloWays(1, "higher") === 12 && A.hiloWays(1, "lower") === 0 && A.hiloWays(13, "higher") === 0 && A.hiloWays(13, "lower") === 12 && A.hiloWays(7, "equal") === 1);
ok("hilo multiplier is 0 before the first win", A.hiloMultiplier(85, []) === 0);
ok("hilo multiplier = rtp * 13 / ways (6 ways -> 1.84x at 85)", A.hiloMultiplier(85, [6]) === 1.84);
ok("hilo multiplier chains multiplicatively", A.hiloMultiplier(85, [6, 6]) === Math.floor(0.85 * (13 / 6) * (13 / 6) * 100 + 1e-9) / 100);
{
  const rank7 = A.hiloOptions(85, 7, []);
  ok("hilo options on a 7: higher 6/13, lower 6/13, equal 1/13", rank7.higher.chance === 46.1538 && rank7.lower.chance === 46.1538 && rank7.equal.chance === 7.6923);
  const ace = A.hiloOptions(85, 1, []);
  ok("hilo options on an Ace: lower unavailable", !ace.lower.available && ace.higher.available && ace.equal.available);
  const king = A.hiloOptions(85, 13, []);
  ok("hilo options on a King: higher unavailable", !king.higher.available && king.lower.available);
}
{
  // Exact: for ANY chain of guesses, P(chain) * multiplier = rtp (before cent rounding), so every stopping rule returns rtp.
  let exact = true;
  const r = U();
  for (let n = 0; n < 2000; n++) {
    const len = 1 + r.int(8);
    const ways = Array.from({ length: len }, () => 1 + r.int(12));
    let p = 1, m = 0.85;
    for (const w of ways) { p *= w / A.HILO_RANKS; m *= A.HILO_RANKS / w; }
    if (!near(p * m, 0.85, 1e-9)) exact = false;
    const floored = A.hiloMultiplier(85, ways);
    if (floored > m + 1e-9 || m - floored >= 0.0100001) exact = false; // only floors to the cent, in the player's disfavour
  }
  ok("hilo exact: P(chain) x multiplier = rtp for every chain; cent rounding only floors", exact);
}
{
  // Monte Carlo with real seed-derived cards, random higher/lower, random skips and a random cash-out point.
  // Compared against its own standard error (payouts are heavy-tailed, so a fixed tolerance would be flaky).
  const rtp = 85, N = 300_000;
  let sum = 0, sumSq = 0;
  const rng = U();
  for (let n = 0; n < N; n++) {
    const seed = createRoundSeed().seed, id = "mc";
    const cards = [A.hiloCard(seed, id, 0)];
    const chain: number[] = [];
    const stopAt = 1 + rng.int(3);
    let paid = 0;
    for (;;) {
      const cur = cards[cards.length - 1]!;
      if (rng.int(6) === 0) { cards.push(A.hiloCard(seed, id, cards.length)); continue; } // skip
      const avail = (["higher", "lower"] as const).filter((a) => A.hiloWays(cur.rank, a) > 0);
      const action = avail[rng.int(avail.length)]!;
      const next = A.hiloCard(seed, id, cards.length);
      cards.push(next);
      if (A.hiloDirection(cur.rank, next.rank) !== action) break;
      chain.push(A.hiloWays(cur.rank, action));
      if (chain.length >= stopAt) { paid = A.hiloMultiplier(rtp, chain); break; }
    }
    sum += paid; sumSq += paid * paid;
  }
  const mean = sum / N, se = Math.sqrt((sumSq / N - mean * mean) / N);
  ok("hilo Monte Carlo RTP with random actions, skips and cash-out points (within 5 standard errors)", Math.abs(mean - 0.85) <= 5 * se + 0.002, `got ${mean.toFixed(4)} +/- ${se.toFixed(4)}`);
}
{
  const seed = createRoundSeed().seed, id = randomUUID();
  const a = Array.from({ length: 30 }, (_, i) => A.hiloCard(seed, id, i));
  const b = Array.from({ length: 30 }, (_, i) => A.hiloCard(seed, id, i));
  ok("hilo cards are deterministic per (seed, round, index)", JSON.stringify(a) === JSON.stringify(b));
  ok("hilo cards are in range", a.every((c) => c.rank >= 1 && c.rank <= 13 && c.suit >= 0 && c.suit <= 3));
  const counts = new Array(14).fill(0);
  for (let i = 0; i < 26000; i++) counts[A.hiloCard(createRoundSeed().seed, "x", 0).rank]++;
  ok("hilo ranks are uniform", counts.slice(1).every((c) => near(c / 26000, 1 / 13, 0.01)));
}

// ---------------- Mines ----------------
{
  const seed = createRoundSeed().seed, id = randomUUID();
  let allOk = true;
  for (let m = 1; m <= 24; m++) {
    const l = A.minesLayout(seed, id, m);
    if (l.length !== m || new Set(l).size !== m || l.some((t) => t < 0 || t > 24)) allOk = false;
    if (JSON.stringify(l) !== JSON.stringify(A.minesLayout(seed, id, m))) allOk = false;
  }
  ok("mines layout: 1..24 mines, unique tiles 0..24, deterministic", allOk);
  let bad = 0;
  for (const m of [0, 25, -1, 1.5]) { try { A.minesLayout(seed, id, m); } catch { bad++; } }
  ok("mines layout rejects 0 / 25 / negative / fractional mine counts", bad === 4);
  const hits = new Array(25).fill(0), N = 40_000, M = 5;
  for (let i = 0; i < N; i++) for (const t of A.minesLayout(createRoundSeed().seed, "x", M)) hits[t]++;
  ok("mines layout: every tile is a mine with probability m/25", hits.every((h) => near(h / N, M / 25, 0.015)));
  ok("mines multiplier ladder matches 25-tile odds (3 mines, 1 pick)", minesMultiplier(85, 3, 1) === Math.floor((0.85 / (22 / 25)) * 100 + 1e-9) / 100 && near(minesSurviveProb(3, 1), 22 / 25, 1e-12));
}
{
  // proof round trip for a mines result (proof signed over the original key order, read back from jsonb)
  const seed = createRoundSeed().seed, id = randomUUID();
  const mines = A.minesLayout(seed, id, 3);
  const picks = [0, 1, 2, 3, 4, 5, 6, 7].filter((t) => !mines.includes(t)).slice(0, 2);
  const result = { mines, picks, hit: mines[0] };
  const proof = signRoundProof(seed, id, "mines", result, 85);
  const stored = jsonbRoundTrip(result);
  ok("mines proof verifies from a jsonb-reordered result via minesProofOutcome", verifyRoundProof(proof, "mines", A.minesProofOutcome(stored)));
  ok("mines recompute accepts the true layout", A.recomputeMines(seed, id, stored));
  ok("mines recompute rejects a moved mine", !A.recomputeMines(seed, id, { ...stored, mines: [...mines.slice(1), (mines[0]! + 1) % 25] }));
  ok("mines recompute rejects a pick on a mine", !A.recomputeMines(seed, id, { mines, picks: [mines[0]], hit: undefined }));
  ok("mines recompute rejects the wrong seed", !A.recomputeMines(createRoundSeed().seed, id, stored));
}

// ---------------- Proofs + recompute for the arcade games ----------------
{
  const rtp = 85, seed = createRoundSeed().seed, id = randomUUID();

  const lim = A.limbo(rtp, 2, seed, id).detail;
  const limProof = A.signArcadeProof(seed, id, "limbo", lim, rtp);
  ok("limbo proof verifies after a jsonb round trip", A.verifyArcadeProof(limProof, "limbo", jsonbRoundTrip(lim)));
  ok("limbo recompute accepts the real outcome", A.recomputeArcade("limbo", seed, id, rtp, jsonbRoundTrip(lim)));
  ok("limbo proof rejects a tampered roll", !A.verifyArcadeProof(limProof, "limbo", { ...lim, roll: lim.roll + 1 }));
  ok("limbo recompute rejects a forged win", !A.recomputeArcade("limbo", seed, id, rtp, { ...lim, win: !lim.win }));

  const rp = A.rps(96.67, "rock", seed, id).detail;
  const rpProof = A.signArcadeProof(seed, id, "rps", rp, 96.67);
  ok("rps proof verifies after a jsonb round trip", A.verifyArcadeProof(rpProof, "rps", jsonbRoundTrip(rp)));
  ok("rps recompute accepts the real outcome", A.recomputeArcade("rps", seed, id, 96.67, jsonbRoundTrip(rp)));
  ok("rps recompute rejects a changed house pick", !A.recomputeArcade("rps", seed, id, 96.67, { ...rp, house: rp.house === "rock" ? "paper" : "rock" }));

  // Play a whole Hi-Lo round the way arcadePlay.ts does, then verify it.
  const cards: A.Card[] = [A.hiloCard(seed, id, 0)];
  const steps: A.HiLoStep[] = [];
  const chain: number[] = [];
  let skips = 0;
  for (let guess = 0; guess < 3; guess++) {
    const from = cards.length - 1, cur = cards[from]!;
    if (guess === 1) { cards.push(A.hiloCard(seed, id, cards.length)); skips++; steps.push({ type: "skip", from, to: from + 1 }); continue; }
    const action = A.HILO_ACTIONS.find((a) => A.hiloWays(cur.rank, a) > 0)!;
    const next = A.hiloCard(seed, id, cards.length);
    cards.push(next);
    const win = A.hiloDirection(cur.rank, next.rank) === action;
    steps.push({ type: "guess", action, from, to: from + 1, win, ways: A.hiloWays(cur.rank, action) });
    if (!win) break;
    chain.push(A.hiloWays(cur.rank, action));
  }
  const outcome = A.canonical({ cards, steps, wins: chain.length, ways: chain, end: chain.length ? "cashout" : "loss" });
  const hp = A.signArcadeProof(seed, id, "hilo", outcome, rtp);
  ok("hilo proof verifies after a jsonb round trip", A.verifyArcadeProof(hp, "hilo", jsonbRoundTrip(outcome)));
  ok("hilo recompute accepts the real round", A.recomputeArcade("hilo", seed, id, rtp, jsonbRoundTrip(outcome)));
  const forged = jsonbRoundTrip(outcome) as any;
  forged.cards[forged.cards.length - 1].rank = forged.cards[forged.cards.length - 1].rank === 13 ? 12 : forged.cards[forged.cards.length - 1].rank + 1;
  ok("hilo recompute rejects a swapped card", !A.recomputeArcade("hilo", seed, id, rtp, forged));
  ok("hilo proof verifies the seed commitment", hp.seedHash.length === 64 && verifyRoundProof(hp, "hilo", outcome));
  ok("hilo open view never contains the seed", !JSON.stringify(A.hiloOpenView({ roundId: id, bet: 10, rtp, state: { seed, seedHash: "h", cards: [cards[0]!], chain: [], steps: [], skips: 0 } })).includes(seed));
}

// ---------------- Keno ----------------
{
  ok("keno picks validation accepts 1..10 different numbers from 1..40",
    A.isKenoPicks([1]) && A.isKenoPicks([40, 1, 20]) && A.isKenoPicks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  ok("keno picks validation rejects empty / 11 picks / duplicates / 0 / 41 / 1.5 / non-numbers",
    !A.isKenoPicks([]) && !A.isKenoPicks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) && !A.isKenoPicks([5, 5]) && !A.isKenoPicks([0]) &&
    !A.isKenoPicks([41]) && !A.isKenoPicks([1.5]) && !A.isKenoPicks(["1"] as any) && !A.isKenoPicks("12" as any) && !A.isKenoPicks(null as any));
  let sumOk = true;
  for (let n = 1; n <= 10; n++) { let s = 0; for (let k = 0; k <= n; k++) s += A.kenoHitChance(n, k); if (!near(s, 1, 1e-12)) sumOk = false; }
  ok("keno hit chances sum to 1 for every pick count", sumOk);

  let erOk = true, worst = 0;
  for (const rtp of [50, 85, 96.67, 100]) for (let n = 1; n <= 10; n++) {
    const er = A.kenoExpectedReturn(rtp, n);
    worst = Math.max(worst, rtp / 100 - er);
    if (er > rtp / 100 + 1e-9 || er < rtp / 100 - 0.004) erOk = false;
  }
  ok("keno expected return is never above the RTP and within 0.4% of it (all pick counts, RTP 50 / 85 / 96.67 / 100)", erOk, `worst shortfall ${worst.toFixed(4)}`);

  let shapeOk = true;
  for (let n = 1; n <= 10; n++) {
    const t = A.kenoPaytable(85, n);
    const paying = t.filter((m) => m > 0);
    if (!paying.length || Math.min(...paying) < 1.1 || Math.max(...t) > A.KENO_MAX_MULTIPLIER) shapeOk = false;
    for (let k = 1; k <= n; k++) if (t[k]! < t[k - 1]!) shapeOk = false; // more hits never pay less
  }
  ok("keno at RTP 85: every paying hit count pays 1.10x or more, at most 1000x, and more hits never pay less", shapeOk);

  const seed = createRoundSeed().seed, id = randomUUID();
  const a = A.keno(85, [3, 1, 2], seed, id), b = A.keno(85, [40, 39], seed, id);
  ok("keno draw is 10 different sorted numbers from 1..40", a.detail.drawn.length === 10 && new Set(a.detail.drawn).size === 10 &&
    a.detail.drawn.every((n, i, arr) => n >= 1 && n <= 40 && (i === 0 || arr[i - 1]! < n)));
  ok("keno draw does not depend on the picks (same seed, same draw)", JSON.stringify(a.detail.drawn) === JSON.stringify(b.detail.drawn));
  ok("keno hits are exactly the picks that were drawn; picks are returned sorted",
    JSON.stringify(a.detail.picks) === "[1,2,3]" && a.detail.hits.every((n) => a.detail.drawn.includes(n) && a.detail.picks.includes(n)) &&
    a.detail.hitCount === a.detail.picks.filter((n) => a.detail.drawn.includes(n)).length);
  ok("keno rejects invalid picks", (() => { try { A.keno(85, [1, 1], seed, id); return false; } catch { return true; } })());

  // Monte Carlo: 3 picks (pays on 2 and 3 hits)
  const N = 600_000, picks = [4, 17, 33];
  let paid = 0;
  for (let i = 0; i < N; i++) paid += A.keno(85, picks, createRoundSeed().seed, "mc").multiplier;
  ok("keno Monte Carlo RTP (3 picks, 600k rounds) is close to 85%", near(paid / N, 0.85, 0.02), `${(paid / N * 100).toFixed(2)}%`);

  const out = a.detail, proof = A.signArcadeProof(seed, id, "keno", out, 85);
  ok("keno proof verifies after a jsonb round trip", A.verifyArcadeProof(proof, "keno", jsonbRoundTrip(out)));
  ok("keno recompute accepts the real outcome", A.recomputeArcade("keno", seed, id, 85, jsonbRoundTrip(out)));
  ok("keno recompute rejects a changed draw", !A.recomputeArcade("keno", seed, id, 85, { ...out, drawn: [...out.drawn.slice(1), out.drawn[0] === 40 ? 39 : 40] }));
  ok("keno recompute rejects forged hits", !A.recomputeArcade("keno", seed, id, 85, { ...out, hits: out.hits.length ? [] : [out.picks[0]!], hitCount: out.hits.length ? 0 : 1 }));
  ok("keno proof rejects a tampered outcome", !A.verifyArcadeProof(proof, "keno", { ...out, hitCount: out.hitCount + 1 }));
  ok("keno is an arcade game", A.isArcadeGame("keno") && A.isArcadeGame("scratch"));
}

// ---------------- Scratch ----------------
{
  let erOk = true, sumOk = true;
  for (const rtp of [50, 60, 85, 96.67, 100]) {
    const p = A.scratchChances(rtp);
    if (!near(p.reduce((s, x, i) => s + x * A.SCRATCH_PRIZES[i]!, 0), rtp / 100, 1e-12)) erOk = false;
    if (!(p.reduce((s, x) => s + x, 0) < 1) || p.some((x) => !(x > 0))) sumOk = false;
  }
  ok("scratch expected return equals the RTP exactly (RTP 50 / 60 / 85 / 96.67 / 100)", erOk);
  ok("scratch chances are positive and add up to less than 1", sumOk);
  ok("scratch tier boundaries: u=0 is the smallest prize, u near 1 is no prize, just below the total is the biggest prize",
    A.scratchTier(85, 0) === 0 && A.scratchTier(85, 0.999999) === -1 &&
    A.scratchTier(85, A.scratchChances(85).reduce((s, x) => s + x, 0) - 1e-9) === A.SCRATCH_PRIZES.length - 1);

  let gridOk = true;
  const count = (g: string[]) => { const m: Record<string, number> = {}; for (const s of g) m[s] = (m[s] ?? 0) + 1; return m; };
  for (let tier = -1; tier < A.SCRATCH_PRIZES.length; tier++) for (let i = 0; i < 300; i++) {
    const g = A.scratchGrid(createRoundSeed().seed, "g" + i, tier), m = count(g);
    if (g.length !== 9 || g.some((s) => !(A.SCRATCH_SYMBOLS as readonly string[]).includes(s))) gridOk = false;
    const triples = Object.entries(m).filter(([, c]) => c >= 3);
    if (tier < 0 ? triples.length !== 0 : triples.length !== 1 || triples[0]![0] !== A.SCRATCH_SYMBOLS[tier] || triples[0]![1] !== 3) gridOk = false;
    if (Object.values(m).some((c) => c > 3)) gridOk = false;
  }
  ok("scratch card: winning card has exactly three of the prize symbol and no other triple; losing card has no triple (2100 cards)", gridOk);

  const N = 400_000, hits = new Array(A.SCRATCH_PRIZES.length).fill(0);
  let paid = 0, wins = 0;
  for (let i = 0; i < N; i++) {
    const r = A.scratch(85, createRoundSeed().seed, "mc");
    paid += r.multiplier;
    if (r.detail.win) { wins++; hits[A.SCRATCH_SYMBOLS.indexOf(r.detail.symbol as any)]++; }
  }
  const exp = A.scratchChances(85);
  ok("scratch Monte Carlo RTP (400k cards) is close to 85%", near(paid / N, 0.85, 0.07), `${(paid / N * 100).toFixed(2)}%`);
  ok("scratch Monte Carlo win rate matches the chances", near(wins / N, exp.reduce((s, x) => s + x, 0), 0.005), `${(wins / N * 100).toFixed(2)}%`);
  ok("scratch smallest prize frequency matches its chance", near(hits[0] / N, exp[0]!, 0.004), `${(hits[0] / N * 100).toFixed(2)}%`);

  const seed = createRoundSeed().seed, id = randomUUID();
  const lose = (() => { for (let i = 0; i < 1000; i++) { const r = A.scratch(85, seed, "l" + i); if (!r.detail.win) return { id: "l" + i, r }; } throw new Error("no losing card"); })();
  const won = (() => { for (let i = 0; i < 200_000; i++) { const r = A.scratch(85, seed, "w" + i); if (r.detail.win) return { id: "w" + i, r }; } throw new Error("no winning card"); })();
  ok("scratch is deterministic for a seed + round id", JSON.stringify(A.scratch(85, seed, lose.id)) === JSON.stringify(lose.r));
  ok("scratch winning card pays the multiplier of its symbol, losing card pays 0",
    won.r.multiplier === A.SCRATCH_PRIZES[A.SCRATCH_SYMBOLS.indexOf(won.r.detail.symbol as any)] && lose.r.multiplier === 0 && lose.r.detail.symbol === null);
  ok("scratch stored multiplier: matches the symbol's prize for a winning card and 0 for a losing card",
    A.scratchStoredMultiplier(jsonbRoundTrip(won.r.detail)) === won.r.multiplier && A.scratchStoredMultiplier(jsonbRoundTrip(lose.r.detail)) === 0);
  ok("scratch stored multiplier: rejects malformed outcomes (win without symbol, loss with symbol, unknown symbol, missing flag)",
    A.scratchStoredMultiplier({ win: true, symbol: null }) === null && A.scratchStoredMultiplier({ win: false, symbol: "s1" }) === null &&
    A.scratchStoredMultiplier({ win: true, symbol: "s9" }) === null && A.scratchStoredMultiplier({}) === null && A.scratchStoredMultiplier(null) === null);
  for (const [label, c] of [["losing", lose], ["winning", won]] as const) {
    const proof = A.signArcadeProof(seed, c.id, "scratch", c.r.detail, 85);
    ok(`scratch ${label} card: proof verifies after a jsonb round trip`, A.verifyArcadeProof(proof, "scratch", jsonbRoundTrip(c.r.detail)));
    ok(`scratch ${label} card: recompute accepts the real outcome`, A.recomputeArcade("scratch", seed, c.id, 85, jsonbRoundTrip(c.r.detail)));
    ok(`scratch ${label} card: recompute rejects a flipped win flag`, !A.recomputeArcade("scratch", seed, c.id, 85, { ...c.r.detail, win: !c.r.detail.win }));
    const g = [...c.r.detail.grid]; g[0] = g[0] === "s1" ? "s2" : "s1";
    ok(`scratch ${label} card: recompute rejects a changed cell`, !A.recomputeArcade("scratch", seed, c.id, 85, { ...c.r.detail, grid: g }));
    ok(`scratch ${label} card: proof rejects a tampered outcome`, !A.verifyArcadeProof(proof, "scratch", { ...c.r.detail, win: !c.r.detail.win }));
  }
}

console.log(fails ? `\n${fails} FAILED` : "\nall arcade checks passed");
process.exit(fails ? 1 : 0);
