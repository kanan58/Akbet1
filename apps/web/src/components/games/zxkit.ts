// Small helpers shared by the Mines, Hi-Lo and Limbo screens.

/** 12.5 -> "12.50". Used for every coin amount shown on the tables. */
export const money = (n: number): string =>
  Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Round DOWN to cents, so a cash-out preview never promises more than the server pays. */
export const floor2 = (n: number): number => Math.floor(n * 100 + 1e-9) / 100;

/** True when the player wants less motion or has the browser data saver on: games then skip their count-up animations. */
export function calm(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
    const conn = (navigator as any).connection;
    return !!(conn && conn.saveData);
  } catch {
    return false;
  }
}

/** Short vibration on phones that support it (a tap on a gem, a bigger buzz on a mine). Never throws. */
export function buzz(pattern: number | number[]): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
  } catch { /* not supported */ }
}
