// Quick checks for the sports maths. Run: npm run test:sports
import { computeBetSettlement, consensus, legResult, priceFrom, labelFor } from "../src/sports/odds.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };

const ev = { home_team: "A", away_team: "B", bookmakers: [1, 2, 3].map((i) => ({
  markets: [
    { key: "h2h", outcomes: [{ name: "A", price: 2.0 + i * 0.02 }, { name: "B", price: 3.6 }, { name: "Draw", price: 3.4 }] },
    { key: "totals", outcomes: [{ name: "Over", price: 1.9, point: 2.5 }, { name: "Under", price: 1.95, point: 2.5 }] },
  ] })) };
const rows = consensus(ev);
const h2h = rows.filter((r) => r.market === "h2h");
ok("h2h probabilities sum to 1", Math.abs(h2h.reduce((s, r) => s + r.fair, 0) - 1) < 1e-9);
ok("double chance 1x = home + draw", Math.abs(rows.find((r) => r.selection === "1x")!.fair - (h2h[0].fair + h2h[1].fair)) < 1e-9);
const tt = rows.filter((r) => r.market === "totals");
ok("totals pair sums to 1", tt.length === 2 && Math.abs(tt[0].fair + tt[1].fair - 1) < 1e-9);

// house margin: book percentage should be about 100 + margin
const book = h2h.reduce((s, r) => s + 1 / priceFrom(r.fair, 7), 0);
console.log("book at 7% margin:", (book * 100).toFixed(1) + "%");
ok("book is 105-110% at 7% margin", book > 1.05 && book < 1.1);
ok("odds never below 1.01", priceFrom(0.99, 7) === 1.01);

ok("home win 2-1", legResult("h2h", 0, "home", 2, 1) === "won");
ok("draw 1-1 loses home bet", legResult("h2h", 0, "home", 1, 1) === "lost");
ok("1x on away win loses", legResult("dc", 0, "1x", 0, 1) === "lost");
ok("12 on draw loses", legResult("dc", 0, "12", 1, 1) === "lost");
ok("x2 on draw wins", legResult("dc", 0, "x2", 1, 1) === "won");
ok("over 2.5 with 3 goals", legResult("totals", 2.5, "over", 2, 1) === "won");
ok("under 2.5 with 3 goals loses", legResult("totals", 2.5, "under", 2, 1) === "lost");
ok("totals exact line is void", legResult("totals", 3, "over", 2, 1) === "void");
ok("label", labelFor("totals", 2.5, "over", "A", "B") === "A vs B: Over 2.5");

// bet settlement rules: all void legs record stake as payout (never 0)
const voidSettle = computeBetSettlement(250, [{ odds: 2.1, status: "void" }, { odds: 1.8, status: "void" }], 100_000);
ok("all-void sports bet records refunded stake as payout", voidSettle.ready && voidSettle.status === "void" && voidSettle.payout === 250);
const mixedSettle = computeBetSettlement(100, [{ odds: 2.5, status: "won" }, { odds: 1.9, status: "void" }], 100_000);
ok("won+void accumulator multiplies live leg only", mixedSettle.ready && mixedSettle.status === "won" && mixedSettle.payout === 250);
const lostSettle = computeBetSettlement(100, [{ odds: 2.5, status: "won" }, { odds: 1.9, status: "lost" }], 100_000);
ok("lost leg settles bet as lost with 0 payout", lostSettle.ready && lostSettle.status === "lost" && lostSettle.payout === 0);

// long-run house edge on a fair market: bettor always backs home
let ret = 0; const N = 1_000_000; const ph = h2h[0].fair; const o = priceFrom(ph, 7);
for (let i = 0; i < N; i++) if (Math.random() < ph) ret += o;
console.log("backing home every time returns", (ret / N * 100).toFixed(1) + "%");
process.exit(fails ? 1 : 0);
