// Pure helpers for the Mines screen. The server (services/api/src/games/engine.ts) owns the real multiplier and payout;
// this only formats what it sends and mirrors its cent rounding so the "Cash out" amount matches what is paid.
export const MINES_TILES = 25;
export const MINE_PRESETS = [1, 3, 5, 10] as const;

// Same rule as the server's money(): floor to cents (the 1e-9 absorbs float noise such as 1.1 * 3).
export const money = (n: number): number => Math.floor(n * 100 + 1e-9) / 100;

// What cashing out pays right now. 0 when nothing is open yet.
export const cashValue = (bet: number, multiplier: number): number =>
  bet > 0 && multiplier > 0 ? money(bet * multiplier) : 0;

export const clampMines = (n: number): number =>
  Math.min(MINES_TILES - 1, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));

// 1.1 -> "1.10x", 2778446 -> "2,778,446.00x"
export const fmtX = (m: number): string =>
  `${(Number.isFinite(m) ? m : 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
