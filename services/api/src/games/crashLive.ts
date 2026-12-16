// Shapes the Crash "live board": what other players are doing, anonymously. Pure (no database, no imports) so it can be tested.
// Exposes only a short random-looking tag, the stake and the result of a round. Never a name, an id, or the crash point of an
// open round (that is the secret the whole game rests on). Settled rounds already reveal their crash point to their own player.

export interface LiveRow { user_id: string; tag: string; bet: unknown; status: string; multiplier: unknown }
export interface LivePlayerOut { tag: string; me: boolean; bet: number; state: "riding" | "cashed" | "crashed"; multiplier: number | null }

const stateOf = (status: string): LivePlayerOut["state"] | null =>
  status === "open" ? "riding" : status === "won" || status === "push" ? "cashed" : status === "lost" ? "crashed" : null;

export function shapeLive(rows: LiveRow[], me: string, limit = 20): LivePlayerOut[] {
  const out: LivePlayerOut[] = [];
  for (const r of rows) {
    const state = stateOf(String(r.status));
    const bet = Number(r.bet);
    if (!state || !Number.isFinite(bet)) continue;
    const mult = Number(r.multiplier);
    out.push({
      tag: "P" + String(r.tag).slice(0, 4).toUpperCase(),
      me: r.user_id === me,
      bet: Math.round(bet * 100) / 100,
      state,
      multiplier: state === "cashed" && Number.isFinite(mult) && mult > 0 ? mult : null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Crash points of recently settled rounds, newest first (the history ribbon). Anything that is not a crash point >= 1 is dropped. */
export function shapeRecent(rows: { crash_point: unknown }[], limit = 18): number[] {
  const out: number[] = [];
  for (const r of rows) {
    const n = Number(r.crash_point);
    if (Number.isFinite(n) && n >= 1) out.push(Math.round(n * 100) / 100);
    if (out.length >= limit) break;
  }
  return out;
}
