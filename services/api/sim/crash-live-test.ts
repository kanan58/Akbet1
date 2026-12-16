// Crash live board: the anonymous shape other players see. No database: shapeLive / shapeRecent are pure.
import assert from "node:assert/strict";
import { shapeLive, shapeRecent } from "../src/games/crashLive.ts";

const rows = [
  { user_id: "u-me", tag: "a1b2", bet: "10.00", status: "open", multiplier: "0.00" },
  { user_id: "u-2", tag: "ff00", bet: "25.5", status: "won", multiplier: "2.45" },
  { user_id: "u-3", tag: "c0de", bet: "5", status: "lost", multiplier: "0.00" },
  { user_id: "u-4", tag: "beef", bet: "7", status: "push", multiplier: "1.00" },
  { user_id: "u-5", tag: "dead", bet: "9", status: "weird", multiplier: "3" },
  { user_id: "u-6", tag: "0bad", bet: "abc", status: "open", multiplier: "0" },
];
const out = shapeLive(rows, "u-me");
assert.equal(out.length, 4, "unknown status and non-numeric bets are dropped");
assert.deepEqual(out[0], { tag: "PA1B2", me: true, bet: 10, state: "riding", multiplier: null });
assert.deepEqual(out[1], { tag: "PFF00", me: false, bet: 25.5, state: "cashed", multiplier: 2.45 });
assert.equal(out[2].state, "crashed");
assert.equal(out[2].multiplier, null, "a crashed round shows no multiplier");
assert.equal(out[3].state, "cashed");

// privacy: nothing but tag, me, bet, state, multiplier ever leaves the server; never ids, crash points or seeds
const json = JSON.stringify(out);
for (const secret of ["u-me", "u-2", "u-3", "user_id", "crashPoint", "seed", "state\":\"open"]) assert.ok(!json.includes(secret), secret);
for (const p of out) assert.deepEqual(Object.keys(p).sort(), ["bet", "me", "multiplier", "state", "tag"]);
assert.ok(out.every((p) => /^P[0-9A-F]{4}$/.test(p.tag)));

// at most `limit` rows
const many = Array.from({ length: 50 }, (_, i) => ({ user_id: "u" + i, tag: "abcd", bet: 1, status: "lost", multiplier: 0 }));
assert.equal(shapeLive(many, "x").length, 20);
assert.equal(shapeLive(many, "x", 5).length, 5);
assert.equal(shapeLive([], "x").length, 0);

// recent crash points
assert.deepEqual(shapeRecent([{ crash_point: "3.417" }, { crash_point: 1 }, { crash_point: "0.5" }, { crash_point: null }, { crash_point: "abc" }, { crash_point: 120 }]), [3.42, 1, 120]);
assert.equal(shapeRecent(Array.from({ length: 40 }, () => ({ crash_point: 2 }))).length, 18);

console.log("crash-live tests passed");
