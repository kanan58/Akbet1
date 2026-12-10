// Shared wording for dice rounds. Used by the game screen and by the result / Recent rounds / fairness views in GamesHub.
// Understands both round shapes: the two-dice game ({ die1, die2, pick1, pick2 }) and old slider rounds ({ roll, target, over }),
// so rounds played before the two-dice release still read correctly in history.

export type Lang = "en" | "am";
export type DicePick = "odd" | "even" | 1 | 2 | 3 | 4 | 5 | 6;

const W = {
  en: { odd: "Odd", even: "Even", first: "1st", second: "2nd", yourPick: "Pick", rolled: "Rolled", oldRound: "Old dice round" },
  am: { odd: "ጎዶሎ", even: "ጥንድ", first: "1ኛ", second: "2ኛ", yourPick: "ምርጫ", rolled: "የወጣው", oldRound: "የቀድሞ የዳይስ ዙር" },
};

export const pickLabel = (p: unknown, lang: Lang): string =>
  p === "odd" ? W[lang].odd : p === "even" ? W[lang].even : String(p);

const face = (n: unknown): number | null => {
  const v = Number(n);
  return Number.isInteger(v) && v >= 1 && v <= 6 ? v : null;
};

/** True when the object holds a two-dice result (works for the live response and for a stored round outcome). */
export const isTwoDice = (o: any): boolean => !!o && face(o.die1) !== null && face(o.die2) !== null;

/** One readable line, e.g. "🎲 4 + 2 = 6 · Pick: Odd / 2". Returns "" when the object is not a dice round. */
export function diceSummary(o: any, lang: Lang): string {
  if (!o) return "";
  const w = W[lang];
  if (isTwoDice(o)) {
    const a = Number(o.die1);
    const b = Number(o.die2);
    const pick = o.pick1 !== undefined && o.pick2 !== undefined ? ` · ${w.yourPick}: ${pickLabel(o.pick1, lang)} / ${pickLabel(o.pick2, lang)}` : "";
    return `🎲 ${a} + ${b} = ${a + b}${pick}`;
  }
  if (o.roll !== undefined) return `${w.rolled} ${o.roll} (${o.over ? "≥" : "<"} ${o.target}) · ${w.oldRound}`;
  return "";
}
