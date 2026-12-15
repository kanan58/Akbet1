// Plinko board math: every rows/risk table scales to the configured RTP, the bin matches the path, and the original board is unchanged.
// Run: npm run test:plinko
import assert from "node:assert/strict";
import * as E from "../src/games/engine.ts";

const choose = (n: number, k: number) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; };
let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

test("original board (no options) is unchanged: 10 rows, 11 slots, no rows/risk in the detail", () => {
  const o = E.plinko(96);
  assert.equal(o.detail.path.length, 10);
  assert.equal(o.detail.slots.length, 11);
  assert.deepEqual(o.detail.slots, E.plinkoTable(96).map((x) => x.m));
  assert.equal("rows" in o.detail, false);
});

test("every rows/risk table: symmetric, rows+1 bins, return = configured RTP (within rounding)", () => {
  for (const rtp of [50, 85, 96, 100]) {
    for (const rows of E.PLINKO_ROWS) {
      for (const risk of E.PLINKO_RISKS) {
        const t = E.plinkoTableFor(rtp, rows, risk);
        assert.equal(t.length, rows + 1);
        for (let k = 0; k <= rows; k++) assert.equal(t[k].m, t[rows - k].m, `${rows}_${risk} symmetric`);
        const ev = t.reduce((s, x, k) => s + x.m * (choose(rows, k) / 2 ** rows), 0) * 100;
        assert.ok(ev <= rtp + 1e-6 && ev > rtp - 1.5, `${rows}_${risk} @${rtp}: ${ev}`);
      }
    }
  }
});

test("plinko with options: path length = rows, slot = sum(path), multiplier = slots[slot]", () => {
  for (const rows of E.PLINKO_ROWS) {
    for (const risk of E.PLINKO_RISKS) {
      for (let i = 0; i < 200; i++) {
        const o = E.plinko(96, { rows, risk });
        assert.equal(o.detail.path.length, rows);
        assert.ok(o.detail.path.every((x) => x === 0 || x === 1));
        assert.equal(o.detail.slot, o.detail.path.reduce((a, b) => a + b, 0));
        assert.equal(o.detail.slots.length, rows + 1);
        assert.equal(o.multiplier, o.detail.slots[o.detail.slot]);
        assert.equal((o.detail as any).rows, rows);
        assert.equal((o.detail as any).risk, risk);
      }
    }
  }
});

test("bad rows/risk are rejected", () => {
  assert.throws(() => E.plinkoTableFor(96, 10 as any, "low"), RangeError);
  assert.throws(() => E.plinkoTableFor(96, 8, "x" as any), RangeError);
  assert.equal(E.isPlinkoRows(12), true);
  assert.equal(E.isPlinkoRows(10), false);
  assert.equal(E.isPlinkoRisk("med"), true);
  assert.equal(E.isPlinkoRisk("medium"), false);
});

console.log(`\n${n} plinko tests passed`);
