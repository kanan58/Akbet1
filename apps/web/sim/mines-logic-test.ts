// Unit tests for the Mines helpers (no browser, no server):  npm run test:mines
import { AUTO_CHIPS, isAutoTarget, ladderWindow, outlook, shouldAutoCash, winTier } from "../src/components/games/minesLogic.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };
const steps = [1.03, 1.08, 1.13, 1.18, 1.24, 1.3, 1.37, 1.45, 1.54, 1.64];

{
  const w0 = ladderWindow(steps, 0);
  ok("before the first gem the ladder starts at step 1 and it is the next one", w0[0]!.i === 0 && w0[0]!.state === "next" && w0.length === 5);
  const w3 = ladderWindow(steps, 3);
  ok("after 3 gems: step 3 is the current one, step 4 is next, earlier steps are done", w3.find((p) => p.state === "now")!.i === 2 && w3.find((p) => p.state === "next")!.i === 3 && w3.filter((p) => p.state === "done").length === 2);
  ok("the ladder shows 2 steps back and 5 ahead at most", w3.length === 8 && w3[0]!.i === 0 && w3[w3.length - 1]!.i === 7);
  const w9 = ladderWindow(steps, 9);
  ok("near the end the window stops at the last step", w9[w9.length - 1]!.i === 9 && w9.find((p) => p.state === "next")!.i === 9);
  const wAll = ladderWindow(steps, 10);
  ok("board cleared: every step is done or current, none is next", wAll.every((p) => p.state !== "next" && p.state !== "far") && wAll[wAll.length - 1]!.state === "now");
  ok("no odds, no ladder", ladderWindow([], 2).length === 0);
  ok("values are passed through unchanged", ladderWindow(steps, 3).every((p) => p.m === steps[p.i]));
}
{
  const base = { live: true, auto: 2, mult: 2.1, found: 4, busy: false, alreadyFired: false };
  ok("auto cash-out fires when the multiplier reaches the target", shouldAutoCash(base));
  ok("...exactly at the target too", shouldAutoCash({ ...base, mult: 2 }));
  ok("...not below the target", !shouldAutoCash({ ...base, mult: 1.99 }));
  ok("...never when it is off", !shouldAutoCash({ ...base, auto: 0 }));
  ok("...never before the first gem", !shouldAutoCash({ ...base, found: 0 }));
  ok("...never while a request is running", !shouldAutoCash({ ...base, busy: true }));
  ok("...only once per round", !shouldAutoCash({ ...base, alreadyFired: true }));
  ok("...never when no round is live", !shouldAutoCash({ ...base, live: false }));
}
{
  ok("celebration tiers: none under 2x, nice 2x, big 5x, mega 20x", winTier(1.99) === 0 && winTier(2) === 1 && winTier(4.99) === 1 && winTier(5) === 2 && winTier(19.9) === 2 && winTier(20) === 3);
  const o = outlook(10, 1.45, 1.54);
  ok("next win pays stake x next multiplier, profit is payout minus stake", o.nextPayout === 15.4 && o.profit === 4.5);
  ok("no multiplier yet: no profit, next win still shown", outlook(10, 0, 1.03).profit === 0 && outlook(10, 0, 1.03).nextPayout === 10.3);
  ok("no next step (board cleared): no next win", outlook(10, 9, null).nextPayout === null);
  ok("amounts never round up (floor to the cent)", outlook(0.37, 1.13, 1.18).nextPayout === 0.43);
}
ok("auto chips: off, 1.5, 2, 3, 5, 10", JSON.stringify(AUTO_CHIPS) === "[0,1.5,2,3,5,10]" && isAutoTarget(3) && !isAutoTarget(4) && !isAutoTarget("2"));
process.exit(fails ? 1 : 0);
