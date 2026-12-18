// Checks game break-even push status, HMAC round verification proofs, alert ID validation, and Multi Hot 5 math.
import { z } from "zod";
import {
  MULTI_HOT_BAR,
MULTI_HOT_BAR_EV,
MULTI_HOT_LINES,
multiHotExpectedReturn,
  MULTI_HOT_SYMBOLS,
  createRoundSeed,
  floor2,
  multiHot5,
  multiHotTable,
  FOXY_LINES,
  FOXY_SYMBOLS,
  foxyHot20,
  foxyHotExpectedReturn,
  foxyHotTable,
  foxyLineWin,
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
ok("multiHot5 bar roll is an integer 1..5 and is the applied factor on winning spins",
  Number.isInteger(mhRound.detail.multiplierRoll) && mhRound.detail.multiplierRoll >= 1 && mhRound.detail.multiplierRoll <= 5 &&
  mhRound.detail.hotMultiplier === (mhRound.detail.lines.length ? mhRound.detail.multiplierRoll : 1) &&
  mhRound.detail.multiHot === (mhRound.detail.lines.length > 0 && mhRound.detail.multiplierRoll > 1));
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

// ---- Multi Hot 5: bar ladder, exact RTP and a simulation of the real engine
ok("multi hot bar has 1x,2x,3x,4x,5x with weights adding to 100", MULTI_HOT_BAR.map((b) => b.m).join() === "1,2,3,4,5" && MULTI_HOT_BAR.reduce((a, b) => a + b.w, 0) === 100);
ok("multi hot bar expected value is 1.39", Math.abs(MULTI_HOT_BAR_EV - 1.39) < 1e-9);
for (const rtp of [80, 85, 90, 95]) {
  const er = multiHotExpectedReturn(multiHotTable(rtp));
  ok(`multi hot paytable returns ${rtp}% (never above, within 0.6 points after cent rounding)`, er <= rtp / 100 + 1e-9 && rtp / 100 - er < 0.006);
}
{
  const N = 150000, seen = new Set<number>();
  let paid = 0, wins = 0, boosted = 0, maxMult = 0;
  for (let i = 0; i < N; i++) {
    const r = multiHot5(85);
    paid += r.multiplier; seen.add(r.detail.multiplierRoll);
    if (r.multiplier > 0) wins++;
    if (r.detail.multiHot) boosted++;
    maxMult = Math.max(maxMult, r.multiplier);
    if (r.detail.hotMultiplier > 1 && r.detail.lines.length === 0) throw new Error("boost without a win");
  }
  const rtp = paid / N;
  ok(`multi hot simulation (${N} spins) RTP ${(rtp * 100).toFixed(2)}% is near 85%`, Math.abs(rtp - 0.85) < 0.06);
  ok("multi hot simulation rolled every bar value 1x..5x", [1, 2, 3, 4, 5].every((m) => seen.has(m)));
  ok("multi hot simulation has wins and boosted wins", wins > N * 0.1 && boosted > 0);
  ok("multi hot top possible multiplier stays under 2500x", maxMult < 2500);
}

// ---- Foxy Hot 20: 20 paylines, Wild substitution, exact RTP and a simulation of the real engine
ok("foxy has 20 distinct paylines, each reading one row (0-2) on every reel", FOXY_LINES.length === 20 && new Set(FOXY_LINES.map((l) => l.join())).size === 20 && FOXY_LINES.every((l) => l.length === 5 && l.every((r) => r >= 0 && r <= 2)));
const fxT = foxyHotTable(85);
ok("foxy paytable: every symbol pays more for 4 than for 3, and more for 5 than for 4", FOXY_SYMBOLS.every((s) => fxT[s][0] > 0 && fxT[s][1] > fxT[s][0] && fxT[s][2] > fxT[s][1]));
for (const rtp of [80, 85, 90, 95]) {
  const er = foxyHotExpectedReturn(foxyHotTable(rtp));
  ok(`foxy paytable returns ${rtp}% (never above, within 0.6 points after cent rounding)`, er <= rtp / 100 + 1e-9 && rtp / 100 - er < 0.006);
}
const fl = (s: string) => foxyLineWin(s.split(" ") as never, fxT);
ok("foxy wild substitutes: wild cherry cherry = 3 cherries", fl("wild cherry cherry lemon lemon")?.symbol === "cherry" && fl("wild cherry cherry lemon lemon")?.count === 3);
ok("foxy wilds inside a run extend it: cherry wild wild wild lemon = 4 cherries", fl("cherry wild wild wild lemon")?.count === 4 && fl("cherry wild wild wild lemon")?.wilds === 3);
ok("foxy wild run then fruit pays the better one: wild wild wild seven seven = 5 sevens", fl("wild wild wild seven seven")?.symbol === "seven" && fl("wild wild wild seven seven")?.lineMultiplier === fxT.seven[2]);
ok("foxy five wilds pay the wild line", fl("wild wild wild wild wild")?.symbol === "wild" && fl("wild wild wild wild wild")?.lineMultiplier === fxT.wild[2]);
ok("foxy pays only from reel 1 and needs 3 in a row", fl("cherry cherry lemon lemon lemon") === null && fl("lemon cherry lemon lemon lemon") === null && fl("cherry lemon lemon lemon lemon") === null);
{
  const N = 120000, seen = { wild: 0, lines: 0 };
  let paid = 0, wins = 0, maxMult = 0;
  for (let i = 0; i < N; i++) {
    const r = foxyHot20(85);
    const g = r.detail.grid;
    if (g.length !== 3 || g.some((row) => row.length !== 5)) throw new Error("foxy grid is not 3 rows x 5 reels");
    let sum = 0;
    for (const ln of r.detail.lines) {
      const cells = ln.rows.map((row, reel) => g[row][reel]);
      const base = cells.slice(0, ln.count).find((c) => c !== "wild") ?? "wild";
      if (ln.rows.join() !== FOXY_LINES[ln.lineIndex].join()) throw new Error("foxy line does not match its payline");
      if (!cells.slice(0, ln.count).every((c) => c === base || c === "wild") || ln.symbol !== base) throw new Error("foxy line symbols do not match the grid");
      if (ln.lineMultiplier !== r.detail.paytable[ln.symbol][ln.count - 3]) throw new Error("foxy line multiplier is not from the paytable");
      sum += ln.lineMultiplier; seen.lines++;
    }
    if (Math.abs(r.multiplier - floor2(sum / 20)) > 1e-9) throw new Error("foxy multiplier is not the sum of the lines / 20");
    paid += r.multiplier; if (r.multiplier > 0) wins++; if (r.detail.wildWin) seen.wild++; maxMult = Math.max(maxMult, r.multiplier);
  }
  const rtp = paid / N;
  ok(`foxy simulation (${N} spins) RTP ${(rtp * 100).toFixed(2)}% is near 85%`, Math.abs(rtp - 0.85) < 0.06);
  ok("foxy simulation has a healthy hit rate (25% - 60% of spins pay something)", wins > N * 0.25 && wins < N * 0.6);
  ok("foxy simulation has wins that the Wild helped to complete", seen.wild > 0);
  ok("foxy top possible multiplier stays under 3000x", maxMult < 3000);
}
const fxRound = foxyHot20(85);
const fxProof = signRoundProof(seed, "00000000-0000-0000-0000-000000000003", "foxy-hot-20", fxRound.detail, 85);
ok("foxy-hot-20 HMAC round proof verifies cleanly", verifyRoundProof(fxProof, "foxy-hot-20", fxRound.detail));
ok("foxy-hot-20 a different game id fails verification", !verifyRoundProof(fxProof, "multi-hot-5", fxRound.detail));

process.exit(fails ? 1 : 0);
