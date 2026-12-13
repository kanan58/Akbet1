"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import "./arcade.css";
import "./batch1.css";
import "./keno-scratch.css";

const TEXT = {
  en: { hint: "Match 3 equal prizes to win", buy: "Scratch a card", win: "You win", none: "No win this time", prizes: "Prizes", chance: "chance", card: "Your card" },
  am: { hint: "ለማሸነፍ 3 እኩል ሽልማቶችን ያዛምዱ", buy: "ካርድ ይፋቁ", win: "አሸንፈዋል", none: "በዚህ ጊዜ አላሸነፉም", prizes: "ሽልማቶች", chance: "ዕድል", card: "ካርድዎ" },
};
type Prize = { symbol: string; multiplier: number; chance: number };
// Same list as the API. The page asks /games/scratch/odds for the live chances; this is only the fallback for the labels.
const FALLBACK: Prize[] = [2, 5, 10, 50, 200, 1000].map((multiplier, i) => ({ symbol: "s" + (i + 1), multiplier, chance: 0 }));
const CELLS = 9;

export default function ScratchGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play: sound } = useSfx();
  const [prizes, setPrizes] = useState<Prize[]>(FALLBACK);
  const [hasOdds, setHasOdds] = useState(false);

  useEffect(() => {
    let live = true;
    api("/games/scratch/odds").then((o: any) => { if (live && Array.isArray(o.prizes)) { setPrizes(o.prizes); setHasOdds(true); } }).catch(() => {});
    return () => { live = false; };
  }, []);

  const last = lastOut?.game === "scratch" ? lastOut : null;
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) sound("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (last && !busy) sound(last.win ? "win" : "lose"); }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = (symbol: string) => {
    const p = prizes.find((x) => x.symbol === symbol);
    return p ? `×${p.multiplier}` : "?";
  };
  const grid: string[] = !busy && last && Array.isArray(last.grid) ? last.grid : [];
  const msg = busy ? "…" : last ? (last.win ? `${s.win} ${Number(last.multiplier).toFixed(2)}x` : s.none) : s.hint;

  return (
    <div>
      <div className="b1-head"><span /><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <p className="muted" style={{ textAlign: "center", marginTop: 0 }}><b>{msg}</b></p>
      <div className={"sc-grid" + (busy ? " busy" : "")} role="img" aria-label={s.card}>
        {Array.from({ length: CELLS }, (_, i) => {
          const sym = grid[i];
          const winCell = !!(last && last.win && sym && sym === last.symbol);
          return (
            <div
              key={(last?.roundId ?? "new") + ":" + i}
              className={"sc-cell" + (sym ? " rev" : "") + (winCell ? " win" : "")}
              style={{ ["--i" as any]: i }}
            >
              {sym ? label(sym) : "?"}
            </div>
          );
        })}
      </div>
      <button type="button" className="btn" style={{ width: "100%", marginTop: 10 }} disabled={disabled || busy || !(amount > 0)} onClick={() => runBet("/games/scratch", { amount })}>
        {s.buy}
      </button>
      <details style={{ marginTop: 10 }}>
        <summary className="muted">{s.prizes}</summary>
        <div className="sc-prizes">
          {prizes.map((p) => (
            <span key={p.symbol} className="sc-prize"><b>×{p.multiplier}</b>{hasOdds && p.chance > 0 && <small>{Number(p.chance).toFixed(p.chance < 0.1 ? 4 : 2)}% {s.chance}</small>}</span>
          ))}
        </div>
      </details>
    </div>
  );
}
