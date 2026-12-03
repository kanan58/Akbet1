// Checks game break-even push status, HMAC round verification proofs, alert ID validation, and Multi Hot 5 math.
import { z } from "zod";
import {
  MULTI_HOT_LINES,
  MULTI_HOT_SYMBOLS,
  createRoundSeed,
  floor2,
  multiHot5,
  multiHotTable,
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

process.exit(fails ? 1 : 0);
