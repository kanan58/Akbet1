// Run: npm run test:mines
import { MINES_TILES, MINE_PRESETS, cashValue, clampMines, fmtX, money } from "../src/components/games/minesMath.ts";

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };

ok("money floors to cents, never rounds up", money(1.239) === 1.23 && money(0.999) === 0.99);
ok("money survives float noise (1.1 * 3)", money(1.1 * 3) === 3.3);
ok("cashValue = bet x multiplier, floored", cashValue(10, 1.06) === 10.6 && cashValue(33, 1.03) === 33.99);
ok("cashValue is 0 before the first safe pick", cashValue(10, 0) === 0);
ok("cashValue is 0 for a bad bet", cashValue(0, 2) === 0 && cashValue(-5, 2) === 0 && cashValue(NaN, 2) === 0);
ok("cashValue below the stake is allowed (RTP < 100)", cashValue(100, 0.88) === 88);
ok("fmtX always shows two decimals", fmtX(1.1) === "1.10x" && fmtX(21.25) === "21.25x");
ok("fmtX groups thousands", fmtX(2778446) === "2,778,446.00x");
ok("fmtX never prints NaN or Infinity", fmtX(NaN) === "0.00x" && fmtX(Infinity) === "0.00x");
ok("clampMines keeps 1..24", clampMines(0) === 1 && clampMines(99) === MINES_TILES - 1 && clampMines(5.4) === 5 && clampMines(NaN) === 1);
ok("quick presets are valid mine counts", MINE_PRESETS.every((n) => n >= 1 && n <= MINES_TILES - 1));

process.exit(fails ? 1 : 0);
