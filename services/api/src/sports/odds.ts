// Pure odds math: turns bookmaker prices into fair probabilities, then into AKbet prices.
const floor2 = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

// Customer odds from a fair probability and the house margin (percent).
export function priceFrom(fairProb: number, marginPct: number): number {
  return Math.min(100, Math.max(1.01, floor2(1 / (fairProb * (1 + marginPct / 100)))));
}

export type Row = { market: "h2h" | "dc" | "totals"; line: number; selection: string; fair: number };

const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const MIN_BOOKS = 2;

// Averages many bookmakers (after removing each one's margin) into one fair view.
export function consensus(ev: any): Row[] {
  const h2h: Record<string, number[]> = { home: [], draw: [], away: [] };
  const tot: Record<string, { over: number[]; under: number[] }> = {};

  for (const bk of ev.bookmakers ?? []) {
    for (const m of bk.markets ?? []) {
      if (m.key === "h2h") {
        const pr: Record<string, number> = {};
        for (const o of m.outcomes) {
          const k = o.name === ev.home_team ? "home" : o.name === ev.away_team ? "away" : o.name === "Draw" ? "draw" : null;
          if (k && o.price > 1) pr[k] = 1 / o.price;
        }
        if (pr.home && pr.away && pr.draw) {
          const s = pr.home + pr.away + pr.draw;
          for (const k of ["home", "draw", "away"]) h2h[k].push(pr[k] / s);
        }
      } else if (m.key === "totals") {
        const byPoint: Record<string, { over?: number; under?: number }> = {};
        for (const o of m.outcomes) {
          if (!(o.price > 1)) continue;
          const e = (byPoint[o.point] ??= {});
          if (o.name === "Over") e.over = 1 / o.price; else if (o.name === "Under") e.under = 1 / o.price;
        }
        for (const [pt, e] of Object.entries(byPoint)) {
          if (e.over && e.under) {
            const s = e.over + e.under;
            const t = (tot[pt] ??= { over: [], under: [] });
            t.over.push(e.over / s); t.under.push(e.under / s);
          }
        }
      }
    }
  }

  const out: Row[] = [];
  if (h2h.home.length >= MIN_BOOKS) {
    let ph = avg(h2h.home), pd = avg(h2h.draw), pa = avg(h2h.away);
    const s = ph + pd + pa; ph /= s; pd /= s; pa /= s;
    out.push({ market: "h2h", line: 0, selection: "home", fair: ph },
             { market: "h2h", line: 0, selection: "draw", fair: pd },
             { market: "h2h", line: 0, selection: "away", fair: pa },
             { market: "dc", line: 0, selection: "1x", fair: ph + pd },
             { market: "dc", line: 0, selection: "12", fair: ph + pa },
             { market: "dc", line: 0, selection: "x2", fair: pa + pd });
  }
  for (const [pt, t] of Object.entries(tot)) {
    const line = Number(pt);
    if (t.over.length >= MIN_BOOKS && [1.5, 2.5, 3.5].includes(line)) {
      const po = avg(t.over), pu = avg(t.under), s = po + pu;
      out.push({ market: "totals", line, selection: "over", fair: po / s },
               { market: "totals", line, selection: "under", fair: pu / s });
    }
  }
  return out.filter((r) => r.fair > 0.01 && r.fair < 0.985);
}

export function legResult(market: string, line: number, sel: string, h: number, a: number): "won" | "lost" | "void" {
  if (market === "h2h") return (h > a ? "home" : h < a ? "away" : "draw") === sel ? "won" : "lost";
  if (market === "dc") {
    const r = h > a ? "1" : h < a ? "2" : "x";
    const ok = sel === "1x" ? r !== "2" : sel === "12" ? r !== "x" : r !== "1";
    return ok ? "won" : "lost";
  }
  const t = h + a;
  if (t === line) return "void";
  return (sel === "over" ? t > line : t < line) ? "won" : "lost";
}

export function labelFor(market: string, line: number, sel: string, home: string, away: string): string {
  const m = `${home} vs ${away}`;
  if (market === "h2h") return `${m}: ${sel === "home" ? home + " win" : sel === "away" ? away + " win" : "Draw"}`;
  if (market === "dc") return `${m}: Double chance ${sel.toUpperCase()}`;
  return `${m}: ${sel === "over" ? "Over" : "Under"} ${line}`;
}

export function computeBetSettlement(
  stake: number,
  legs: Array<{ odds: number | string; status: string }>,
  maxPayout: number,
): { ready: boolean; status: "won" | "lost" | "void"; payout: number } {
  if (legs.some((l) => l.status === "lost")) return { ready: true, status: "lost", payout: 0 };
  if (legs.some((l) => l.status === "open")) return { ready: false, status: "void", payout: 0 };
  const live = legs.filter((l) => l.status === "won");
  if (!live.length) return { ready: true, status: "void", payout: floor2(stake) };
  const payout = Math.min(floor2(stake * live.reduce((p, l) => p * Number(l.odds), 1)), maxPayout);
  return { ready: true, status: "won", payout };
}
