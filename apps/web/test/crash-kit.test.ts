import assert from "node:assert/strict";
import {
  MILESTONES, cashValue, chipStake, floor2, milestonesCrossed, multAt, multHue, niceStep, normalizeLive, parseTarget, pillOf, pushRecent, roundEnd, secsFor, viewWindow,
} from "../src/components/games/crashKit.ts";

// multiplier maths = the server's (floor2 of e^(growth * secs)), never below 1
assert.equal(multAt(0.12, 0), 1);
assert.equal(multAt(0.12, -5), 1);
assert.equal(multAt(0, 10), 1);
assert.equal(multAt(0.12, 10), floor2(Math.exp(1.2)));          // 3.32
assert.equal(multAt(0.12, 10), 3.32);
assert.ok(multAt(0.12, 1e9) <= 1_000_000);                       // never Infinity
assert.ok(Math.abs(multAt(0.12, secsFor(0.12, 5)) - 5) < 0.02);   // inverse
assert.equal(secsFor(0.12, 1), 0);

// payout preview rounds down (never promises more than the server pays)
assert.equal(cashValue(10, 2.456), 24.56);
assert.equal(cashValue(0, 5), 0);
assert.equal(cashValue(33.33, 1.01), 33.66);

// history pills: blue 1x-2x, purple 2x-10x, gold 10x+
assert.deepEqual([1, 1.99, 2, 9.99, 10, 250].map(pillOf), ["blue", "blue", "purple", "purple", "gold", "gold"]);

// counter colour: green at 1x, red-orange from 10x, hue never increases
assert.equal(multHue(1), 145);
assert.equal(multHue(10), 8);
assert.equal(multHue(1000), 8);
assert.ok(multHue(3) < multHue(1.5));

// milestones fire once each when crossed
assert.deepEqual(milestonesCrossed(1.9, 2.1), [2]);
assert.deepEqual(milestonesCrossed(2, 2.5), []);
assert.deepEqual(milestonesCrossed(1, 120), [...MILESTONES]);
assert.deepEqual(milestonesCrossed(5.1, 4), []);

// graph window grows with the flight, never below the defaults
assert.deepEqual(viewWindow(0, 1), { tMax: 10, yMax: 2 });
assert.ok(viewWindow(30, 36).tMax > 30 && viewWindow(30, 36).yMax > 36);
assert.equal(niceStep(10, 5), 2);
assert.equal(niceStep(1, 4), 0.5);

// quick stake chips
assert.equal(chipStake("half", 10, 100), 5);
assert.equal(chipStake("double", 10, 100), 20);
assert.equal(chipStake("double", 80, 100), 100);                 // capped by balance
assert.equal(chipStake("max", 10, 123.456), 123.45);
assert.equal(chipStake("max", 10, null), 10);                    // balance unknown: unchanged
assert.equal(chipStake("half", 0.01, 100), 0);                   // below one cent is not a stake
assert.equal(chipStake("max", 10, 0), 0);

// auto cash-out target
assert.equal(parseTarget("2"), 2);
assert.equal(parseTarget("2,5"), 2.5);
assert.equal(parseTarget("1.01"), 1.01);
assert.equal(parseTarget("1.00"), null);
assert.equal(parseTarget("abc"), null);
assert.equal(parseTarget(""), null);
assert.equal(parseTarget("99999999"), 1_000_000);

assert.deepEqual(pushRecent([1, 2, 3], 9, 3), [9, 1, 2]);

// what the server said about a finished round
assert.equal(roundEnd(null), null);
assert.equal(roundEnd({ game: "dice", won: true }), null);
assert.equal(roundEnd({ game: "crash", status: "open", open: true, current: 1.5 }), null);
assert.deepEqual(roundEnd({ game: "crash", open: false, status: "lost", won: false, multiplier: 0, payout: 0, crashPoint: 3.41 }),
  { kind: "crashed", crashPoint: 3.41, multiplier: 0, payout: 0 });
assert.deepEqual(roundEnd({ game: "crash", status: "won", won: true, multiplier: 2.45, payout: 24.5, crashPoint: 7.1 }),
  { kind: "cashed", crashPoint: 7.1, multiplier: 2.45, payout: 24.5 });
assert.equal(roundEnd({ game: "crash", status: "lost", crashPoint: "oops" })?.crashPoint, null);
assert.equal(roundEnd({ game: "crash", status: "push", push: true, multiplier: 1, payout: 10 })?.kind, "cashed");

// the live feed is parsed defensively
const live = normalizeLive({
  players: [
    { tag: "P3F9A", me: false, bet: 10, state: "cashed", multiplier: 2.1 },
    { tag: "P0001", me: true, bet: "5", state: "riding", multiplier: 9 },
    { tag: "PBAD", bet: 1, state: "hacked" },
    { tag: 5, bet: 1, state: "riding" },
    { tag: "PNAN", bet: "x", state: "riding" },
  ],
  recent: [3.2, "1.5", 0.4, "x", null, 12],
});
assert.equal(live.players.length, 2);
assert.equal(live.players[1].multiplier, null);                  // a rider has no multiplier yet
assert.deepEqual(live.recent, [3.2, 1.5, 12]);
assert.deepEqual(normalizeLive(undefined), { players: [], recent: [] });
assert.deepEqual(normalizeLive({ players: "no", recent: 5 }), { players: [], recent: [] });

console.log("crash-kit web tests passed");
