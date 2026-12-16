// Shapes the read-only Crash "live board" feed. Self-contained (no project imports) so it can be unit-tested without a database.
// Privacy: other players are only a short masked tag (hash of the user id), a stake and, once settled, the multiplier.
// Never included: names, emails, user ids, an open round's crash point, seeds or anything else that is secret.

export interface LiveRow { user_id: string; tag: string; bet: unknown; status: string; multiplier: unknown }
export interface LivePlayer { tag: string; me: boolean; bet: number; state: "riding" | "cashed" | "crashed"; multiplier: number | null }

const stateOf = (status: string): LivePlayer["state"] | null =>
  status === "open" ? "riding" : status === "won" || status === "push" ? "cashed" : status === "lost" ? "crashed" : null;

export function shapeLive(rows: LiveRow[], me: string, limit = 20): LivePlayer[] {
  const out: LivePlayer[] = [];
  for (const r of rows) {
    const state = stateOf(String(r.status));
    const bet = Number(r.bet);
    if (!state || !Number.isFinite(bet)) continue;
    const m = Number(r.multiplier);
    out.push({
      tag: "P" + String(r.tag).slice(0, 4).toUpperCase(),
      me: r.user_id === me,
      bet: Math.round(bet * 100) / 100,
      state,
      multiplier: state === "cashed" && Number.isFinite(m) && m > 0 ? Math.round(m * 100) / 100 : null,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Crash points of recently settled rounds, newest first. Only finite values of at least 1. */
export function shapeRecent(rows: { crash_point: unknown }[], limit = 18): number[] {
  const out: number[] = [];
  for (const r of rows) {
    const n = Number(r.crash_point);
    if (Number.isFinite(n) && n >= 1) out.push(Math.round(n * 100) / 100);
    if (out.length >= limit) break;
  }
  return out;
}
