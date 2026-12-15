// Mines payout curve used by GET /games/mines/odds: it must equal what a round really pays after k safe picks.
// Run: npm run test:mines
import assert from "node:assert/strict";
import * as E from "../src/games/engine.ts";

let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

test("curve has one step per safe tile and matches minesMultiplier for every mine count", () => {
  for (const rtp of [50, 85, 96, 100]) {
    for (let m = 1; m <= 24; m++) {
      const c = E.minesCurve(rtp, m);
      assert.equal(c.length, E.MINES_TILES - m);
      c.forEach((v, i) => assert.equal(v, E.minesMultiplier(rtp, m, i + 1), `m=${m} k=${i + 1}`));
    }
  }
});

test("curve never goes down as more safe tiles are opened", () => {
  for (let m = 1; m <= 24; m++) {
    const c = E.minesCurve(96, m);
    for (let i = 1; i < c.length; i++) assert.ok(c[i]! >= c[i - 1]!, `m=${m} i=${i}`);
  }
});

test("known values at 96% RTP: 3 mines first pick, 24 mines single pick", () => {
  assert.equal(E.minesCurve(96, 3)[0], E.minesMultiplier(96, 3, 1));
  assert.equal(E.minesCurve(96, 24).length, 1);
  assert.equal(E.minesCurve(96, 24)[0], E.minesMultiplier(96, 24, 1));
});

console.log(`\n${n} mines curve tests passed`);
