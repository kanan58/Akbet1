// Rock Paper Scissors screen logic: ring landing math, segment picking and the W / T / L strip.
import assert from "node:assert/strict";
import { SEGMENTS, SEG_DEG, fmtX, landAngle, pillOf, segmentFor, segmentType, type Result } from "../src/components/games/rpsLogic.ts";

const norm = (n: number) => ((n % 360) + 360) % 360;
let n = 0;
const test = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

test("the ring has 12 segments, 4 per outcome, in a repeating win / tie / loss pattern", () => {
  const count: Record<Result, number> = { win: 0, tie: 0, loss: 0 };
  for (let i = 0; i < SEGMENTS; i++) count[segmentType(i)]++;
  assert.deepEqual(count, { win: 4, tie: 4, loss: 4 });
});

test("segmentFor always returns a segment of the wanted outcome, whatever the random number", () => {
  for (const res of ["win", "tie", "loss"] as Result[]) {
    const seen = new Set<number>();
    for (const r of [0, 0.1, 0.24, 0.25, 0.49, 0.5, 0.74, 0.75, 0.999, 1, -1, 5]) {
      const seg = segmentFor(res, r);
      assert.ok(seg >= 0 && seg < SEGMENTS, `seg ${seg}`);
      assert.equal(segmentType(seg), res);
      seen.add(seg);
    }
    assert.equal(seen.size, 4, `${res} uses all four of its segments`);
  }
});

test("landAngle puts the centre of the chosen segment under the pointer, after at least 2 full turns", () => {
  for (const from of [0, 17.5, 90, 359.9, 1234.5, -45]) {
    for (let seg = 0; seg < SEGMENTS; seg++) {
      const to = landAngle(from, seg, 2);
      assert.ok(to >= from + 720 - 1e-9, `turns from=${from} seg=${seg}`);
      assert.ok(to < from + 720 + 360 + 1e-9, `no extra lap from=${from} seg=${seg}`);
      const centre = norm(seg * SEG_DEG + SEG_DEG / 2 + to);
      assert.ok(Math.min(centre, 360 - centre) < 1e-6, `from=${from} seg=${seg} centre=${centre}`);
    }
  }
});

test("pillOf maps history rows to W / T / L", () => {
  assert.deepEqual(pillOf({ status: "won", multiplier: 1.9 }), { kind: "w", m: 1.9 });
  assert.deepEqual(pillOf({ status: "push", multiplier: 1 }), { kind: "t", m: 1 });
  assert.deepEqual(pillOf({ status: "lost", multiplier: 0 }), { kind: "l", m: 0 });
  assert.deepEqual(pillOf({ multiplier: "1.9" }), { kind: "w", m: 1.9 });
  assert.deepEqual(pillOf({}), { kind: "l", m: 0 });
});

test("fmtX trims trailing zeros", () => {
  assert.equal(fmtX(1.9), "1.9");
  assert.equal(fmtX(1), "1");
  assert.equal(fmtX(0), "0");
  assert.equal(fmtX(1.234), "1.23");
});

console.log(`\n${n} rps logic tests passed`);
