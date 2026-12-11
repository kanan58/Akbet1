// Checks game break-even push status, HMAC round verification proofs, alert ID validation, and Multi Hot 5 math.
import { z } from "zod";
import {
  MINES_TILES,
  MULTI_HOT_LINES,
  MULTI_HOT_SYMBOLS,
  createRoundSeed,
  floor2,
  minesMultiplier,
  minesSurviveProb,
  multiHot5,
  multiHotTable,
  placeMines,
  roundStatus,
  signRoundProof,
  verifyRoundProof,
} from "../src/games/engine.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };

ok("1.00x break-even payout is marked as push", roundStatus(50, 50) === "push");
ok("profit payout is marked as won", roundStatus(75, 50) === "won");
ok("zero payout is marked as lost", roundStatus(0, 50) === "lost");
ok("partial return (< stake) is marked as lost", roundStatus(25, 50) === "lost");

const { seed } = createRoundSeed();
const outcome = { roll: 24.5, target: 50, over: false, win: true, chance: 50 };
const proof = signRoundProof(seed, "00000000-0000-0000-0000-000000000001", "dice", outcome, 85);
ok("valid HMAC round proof verifies cleanly", verifyRoundProof(proof, "dice", outcome));
ok("tampered outcome fails verification", !verifyRoundProof(proof, "dice", { ...outcome, roll: 99 }));
ok("tampered seed fails verification", !verifyRoundProof({ ...proof, seed: "00".repeat(16) }, "dice", outcome));

const mhTable = multiHotTable(85);
ok("multiHotTable lemon base multiplier is 1.00x push", mhTable.lemon === 1);
ok("multiHotTable all symbol payouts positive", MULTI_HOT_SYMBOLS.every((s) => mhTable[s] > 0));

const mhRound = multiHot5(85);
const flat = mhRound.detail.grid.flat();
ok("multiHot5 returns 3x3 valid symbol grid", mhRound.detail.grid.length === 3 && flat.length === 9 && flat.every((s) => MULTI_HOT_SYMBOLS.includes(s)));
ok("multiHot5 hotMultiplier is 1 or 5", mhRound.detail.hotMultiplier === 1 || mhRound.detail.hotMultiplier === 5);
ok("multiHot5 line wins match MULTI_HOT_LINES and multiplier sum",
  mhRound.detail.lines.every((ln) =>
    ln.lineIndex >= 0 && ln.lineIndex < MULTI_HOT_LINES.length &&
    ln.cells.every((idx) => flat[idx] === ln.symbol) &&
    ln.payoutMultiplier === floor2(ln.baseMultiplier * mhRound.detail.hotMultiplier)
  ) &&
  Math.abs(mhRound.multiplier - floor2(mhRound.detail.lines.reduce((a, l) => a + l.payoutMultiplier, 0))) < 1e-9
);

const mhProof = signRoundProof(seed, "00000000-0000-0000-0000-000000000002", "multi-hot-5", mhRound.detail, 85);
ok("multi-hot-5 HMAC round proof verifies cleanly", verifyRoundProof(mhProof, "multi-hot-5", mhRound.detail));

const alertIdSchema = z.coerce.number().int().positive();
ok("positive integer alert ID passes", alertIdSchema.safeParse("42").success);
ok("non-numeric alert ID rejected", !alertIdSchema.safeParse("abc").success);
ok("zero alert ID rejected", !alertIdSchema.safeParse("0").success);
ok("negative alert ID rejected", !alertIdSchema.safeParse("-5").success);

// ---- Mines math: the server pays floor2(RTP / P(survive k picks)) ----
ok("mines: 1 mine, first pick survives with 24/25", Math.abs(minesSurviveProb(1, 1) - 24 / 25) < 1e-12);
ok("mines: 24 mines, first pick survives with 1/25", Math.abs(minesSurviveProb(24, 1) - 1 / 25) < 1e-12);
ok("mines: clearing every safe tile has probability 1/C(25,m) (m=3 -> 1/2300)", Math.abs(minesSurviveProb(3, MINES_TILES - 3) - 1 / 2300) < 1e-12);
ok("mines: multiplier 85% RTP, 1 mine, 1 pick = 0.88x", minesMultiplier(85, 1, 1) === 0.88);
ok("mines: multiplier 85% RTP, 24 mines, 1 pick = 21.25x", minesMultiplier(85, 24, 1) === 21.25);
{
  let finite = true, climbs = true, fair = true, grows = true;
  for (const rtp of [50, 85, 100]) {
    for (let m = 1; m < MINES_TILES; m++) {
      let prev = 0;
      for (let k = 1; k <= MINES_TILES - m; k++) {
        const x = minesMultiplier(rtp, m, k);
        const p = minesSurviveProb(m, k);
        if (!Number.isFinite(x) || x <= 0) finite = false;
        if (x < prev) climbs = false;                              // more safe picks never pays less
        if (x * p > rtp / 100 + 1e-9 || x * p < rtp / 100 - 0.01 * p - 1e-9) fair = false;   // expected return stays within one cent of RTP
        if (m < MINES_TILES - 1 && k <= MINES_TILES - m - 1 && minesMultiplier(rtp, m + 1, k) < x) grows = false;   // more mines never pays less
        prev = x;
      }
    }
  }
  ok("mines: every multiplier is finite and positive (RTP 50/85/100, 1-24 mines, every pick)", finite);
  ok("mines: multiplier never drops as safe picks increase", climbs);
  ok("mines: multiplier x survival probability stays within a cent of the RTP", fair);
  ok("mines: for the same pick number, more mines never pay less", grows);
}
{
  let good = true;
  for (let m = 1; m < MINES_TILES; m++) {
    const placed = placeMines(m);
    if (placed.length !== m || new Set(placed).size !== m || placed.some((t) => !Number.isInteger(t) || t < 0 || t >= MINES_TILES)) good = false;
  }
  ok("mines: placeMines returns m distinct tiles inside the board for every mine count", good);
}

process.exit(fails ? 1 : 0);
