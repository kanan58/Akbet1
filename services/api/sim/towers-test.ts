// Pure (no database) checks for Towers: level table, exact RTP of the ladder, seed-derived traps, Monte Carlo RTP of "cash out after k rows"
// strategies on every level, and proof / recompute / tamper tests.
//   npm run test:towers
import { createHash } from "node:crypto";
import * as A from "../src/games/arcade.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => { console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : "")); if (!cond) fails++; };
const throws = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
const seedFor = (i: number) => createHash("sha256").update(`towers-test-${i}`).digest("hex");
const LEVELS = A.TOWERS_LEVEL_IDS;
const RTPS = [50, 70, 85, 92.5, 99.99, 100];

ok("8 rows and four levels", A.TOWERS_ROWS === 8 && LEVELS.length === 4 && A.isTowersLevel("hard") && !A.isTowersLevel("insane") && !A.isTowersLevel(3));
ok("level table: easy 4/1, medium 3/1, hard 2/1, expert 3/2", A.TOWERS_LEVELS.easy.width === 4 && A.TOWERS_LEVELS.easy.traps === 1 && A.TOWERS_LEVELS.medium.width === 3 &&
  A.TOWERS_LEVELS.hard.width === 2 && A.TOWERS_LEVELS.expert.width === 3 && A.TOWERS_LEVELS.expert.traps === 2);
ok("every row always keeps at least one safe tile", LEVELS.every((l) => A.TOWERS_LEVELS[l].traps >= 1 && A.TOWERS_LEVELS[l].traps < A.TOWERS_LEVELS[l].width));

// ---- ladder: exact return ----
ok("0 rows pays 0; rows out of range or fractional are rejected", A.towersMultiplier(85, "easy", 0) === 0 && throws(() => A.towersMultiplier(85, "easy", 9)) && throws(() => A.towersMultiplier(85, "easy", -1)) && throws(() => A.towersMultiplier(85, "easy", 1.5)));
{
  let never = true, close = true, mono = true, bad = "";
  for (const l of LEVELS) for (const rtp of RTPS) {
    let prev = 0;
    for (let k = 1; k <= A.TOWERS_ROWS; k++) {
      const m = A.towersMultiplier(rtp, l, k), p = A.towersClearChance(l, k);
      if (m * p > rtp / 100 + 1e-9) { never = false; bad = `${l} rtp ${rtp} row ${k}`; }
      if (m * p < rtp / 100 - 0.01 * p - 1e-9) { close = false; bad = `${l} rtp ${rtp} row ${k}`; }
      if (m <= prev) mono = false;
      prev = m;
    }
  }
  ok("multiplier x clear chance never exceeds the payout percent", never, bad);
  ok("...and is within one cent of it (floor2 only)", close, bad);
  ok("multipliers strictly rise row by row", mono);
}
ok("easy row 1 at 85% = 1.13x, hard row 8 at 85% = 217.6x", A.towersMultiplier(85, "easy", 1) === 1.13 && A.towersMultiplier(85, "hard", 8) === 217.6);
ok("ladder has 8 rows ending at the row-8 multiplier", (() => { const l = A.towersLadder(85, "medium"); return l.length === 8 && l[7]!.row === 8 && l[7]!.multiplier === A.towersMultiplier(85, "medium", 8); })());

// ---- traps come from the seed ----
{
  let range = true, count = true, det = true, sorted = true;
  for (let i = 0; i < 300; i++) {
    const seed = seedFor(i), id = `r${i}`;
    for (const l of LEVELS) {
      const { width, traps } = A.TOWERS_LEVELS[l];
      for (let row = 0; row < A.TOWERS_ROWS; row++) {
        const t = A.towersTraps(seed, id, l, row);
        if (t.length !== traps || new Set(t).size !== traps) count = false;
        if (t.some((x) => x < 0 || x >= width || !Number.isInteger(x))) range = false;
        if (JSON.stringify(t) !== JSON.stringify([...t].sort((a, b) => a - b))) sorted = false;
        if (JSON.stringify(t) !== JSON.stringify(A.towersTraps(seed, id, l, row))) det = false;
      }
    }
  }
  ok("trap count is exact and distinct for every row / level", count);
  ok("trap indexes are in range and sorted", range && sorted);
  ok("same seed + round + row always gives the same traps", det);
  ok("a different seed or round changes the tower", JSON.stringify(A.towersLayout(seedFor(1), "a", "easy")) !== JSON.stringify(A.towersLayout(seedFor(2), "a", "easy")) &&
    JSON.stringify(A.towersLayout(seedFor(1), "a", "easy")) !== JSON.stringify(A.towersLayout(seedFor(1), "b", "easy")));
}
{
  // every tile is trapped about equally often (no biased position)
  for (const l of LEVELS) {
    const { width, traps } = A.TOWERS_LEVELS[l];
    const n = new Array(width).fill(0);
    const N = 6000;
    for (let i = 0; i < N; i++) for (const t of A.towersTraps(seedFor(i), "u", l, i % 8)) n[t]++;
    const exp = (N * traps) / width;
    ok(`${l}: every tile is a trap about ${(100 * traps / width).toFixed(1)}% of the time`, n.every((c) => Math.abs(c - exp) / exp < 0.08), n.join(","));
  }
}

// ---- Monte Carlo: any strategy returns the payout percent ----
for (const l of LEVELS) {
  const rtp = 85, N = 60000;
  const stops = [1, 3, A.TOWERS_ROWS];
  for (const stop of stops) {
    let paid = 0;
    for (let i = 0; i < N; i++) {
      const seed = seedFor(i + 1000 * stop), id = "mc" + i;
      let cleared = 0;
      for (let row = 0; row < stop; row++) {
        const tile = (i + row) % A.TOWERS_LEVELS[l].width;
        if (A.towersTraps(seed, id, l, row).includes(tile)) { cleared = -1; break; }
        cleared++;
      }
      if (cleared > 0) paid += A.towersMultiplier(rtp, l, cleared);
    }
    const r = paid / N;
    const p = A.towersClearChance(l, stop), sd = Math.sqrt(p * (1 - p)) * A.towersMultiplier(rtp, l, stop) / Math.sqrt(N);
    ok(`${l} stop after ${stop} row(s): simulated return ${(100 * r).toFixed(1)}% is near ${rtp}%`, Math.abs(r - rtp / 100) < 5 * sd + 0.01, `(5 sigma = ${(5 * sd * 100).toFixed(1)})`);
  }
}

// ---- views never leak ----
{
  const seed = seedFor(7), id = "view1";
  const st: A.TowersState = { seed, seedHash: createHash("sha256").update(seed).digest("hex"), level: "medium", stage: 0, picks: [] };
  const v0 = A.towersOpenView({ roundId: id, bet: 10, rtp: 85, state: st }) as any;
  ok("a fresh view has no multiplier, no cash-out and no revealed rows", v0.multiplier === 0 && v0.canCashout === false && v0.cleared.length === 0 && v0.next.row === 0);
  const t0 = A.towersTraps(seed, id, "medium", 0);
  const safe = [0, 1, 2].find((x) => !t0.includes(x))!;
  st.picks.push({ row: 0, tile: safe, safe: true }); st.stage = 1;
  const v1 = A.towersOpenView({ roundId: id, bet: 10, rtp: 85, state: st }) as any;
  ok("after one safe pick: multiplier 1.27 (medium, 85%), only row 0's traps shown", v1.multiplier === A.towersMultiplier(85, "medium", 1) && v1.cleared.length === 1 &&
    JSON.stringify(v1.cleared[0].traps) === JSON.stringify(t0) && v1.canCashout);
  ok("the view never contains the seed or future rows", !JSON.stringify(v1).includes(seed) && v1.layout === undefined && !("seed" in v1));
}

// ---- proof / recompute / tamper ----
function play(seed: string, id: string, level: A.TowersLevel, tiles: number[], end: A.TowersEnd, rtp = 85) {
  const picks: A.TowersPick[] = [];
  let cleared = 0;
  for (let i = 0; i < tiles.length; i++) {
    const safe = !A.towersTraps(seed, id, level, i).includes(tiles[i]!);
    picks.push({ row: i, tile: tiles[i]!, safe });
    if (!safe) break;
    cleared++;
  }
  const lost = picks.length > 0 && !picks[picks.length - 1]!.safe;
  const e = lost ? "loss" : end;
  return A.canonical({ level, picks, cleared, end: e, multiplier: A.towersSettledMultiplier(rtp, level, e, cleared), layout: A.towersLayout(seed, id, level) });
}
{
  const seed = seedFor(42), id = "proof-1", level: A.TowersLevel = "easy";
  const safeTile = (row: number) => [0, 1, 2, 3].find((t) => !A.towersTraps(seed, id, level, row).includes(t))!;
  const trapTile = (row: number) => A.towersTraps(seed, id, level, row)[0]!;
  const win = play(seed, id, level, [safeTile(0), safeTile(1), safeTile(2)], "cashout");
  ok("an honest cash-out recomputes", A.recomputeTowers(seed, id, 85, win));
  const loss = play(seed, id, level, [safeTile(0), trapTile(1)], "cashout");
  ok("an honest loss recomputes and pays 0", A.recomputeTowers(seed, id, 85, loss) && (loss as any).multiplier === 0 && (loss as any).end === "loss");
  const full = play(seed, id, level, Array.from({ length: 8 }, (_, r) => safeTile(r)), "clear");
  ok("clearing all 8 rows recomputes", A.recomputeTowers(seed, id, 85, full) && (full as any).cleared === 8);
  const refund = A.canonical({ level, picks: [], cleared: 0, end: "expired", multiplier: 1, layout: A.towersLayout(seed, id, level) });
  ok("an abandoned round with no row cleared is refunded at 1x and recomputes", A.recomputeTowers(seed, id, 85, refund));

  const clone = () => JSON.parse(JSON.stringify(win));
  const t1 = clone(); t1.picks[1].safe = false;
  ok("tamper: flipping a pick's safe flag is caught", !A.recomputeTowers(seed, id, 85, t1));
  const t2 = clone(); t2.multiplier = 9.99;
  ok("tamper: a higher multiplier is caught", !A.recomputeTowers(seed, id, 85, t2));
  const t3 = clone(); t3.layout[5] = [0];
  ok("tamper: a changed layout is caught", !A.recomputeTowers(seed, id, 85, t3));
  const t4 = clone(); t4.end = "loss";
  ok("tamper: calling a cash-out a loss is caught", !A.recomputeTowers(seed, id, 85, t4));
  const t5 = clone(); t5.picks[0].row = 1;
  ok("tamper: skipping / reordering rows is caught", !A.recomputeTowers(seed, id, 85, t5));
  const t6 = clone(); t6.cleared = 5;
  ok("tamper: a wrong cleared count is caught", !A.recomputeTowers(seed, id, 85, t6));
  const t7 = clone(); t7.picks[0].tile = 9;
  ok("tamper: a tile outside the row is caught", !A.recomputeTowers(seed, id, 85, t7));
  const t8 = clone(); t8.level = "hard";
  ok("tamper: a different level is caught", !A.recomputeTowers(seed, id, 85, t8));
  ok("a different seed does not verify", !A.recomputeTowers(seedFor(43), id, 85, win));
  ok("a different payout percent does not verify", !A.recomputeTowers(seed, id, 70, win));
  ok("garbage outcomes are rejected, not thrown", !A.recomputeTowers(seed, id, 85, null) && !A.recomputeTowers(seed, id, 85, {}) && !A.recomputeTowers(seed, id, 85, { level: "easy", picks: "x", end: "loss" }));

  const proof = A.signArcadeProof(seed, id, "towers", win, 85);
  ok("the signed proof verifies and a changed outcome does not", A.verifyArcadeProof(proof, "towers", win) && !A.verifyArcadeProof(proof, "towers", t2));
  ok("towers is an arcade game, recomputed by the shared entry point", A.isArcadeGame("towers") && A.recomputeArcade("towers", seed, id, 85, win) && !A.recomputeArcade("towers", seed, id, 85, t1));
}

console.log(fails ? `\n${fails} FAILED` : "\nall towers checks passed");
process.exit(fails ? 1 : 0);
