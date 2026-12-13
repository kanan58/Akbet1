"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import "./arcade.css";
import "./batch1.css";
import "./keno-scratch.css";

const TEXT = {
  en: { pick: "Pick 1 to 10 numbers", picked: "Picked", clear: "Clear", quick: "Quick pick", play: "Play", hits: "hits", win: "You win", none: "No win", pays: "Pays", drawn: "Drawn", hitsFor: "Paytable for", numbers: "numbers" },
  am: { pick: "ከ1 እስከ 10 ቁጥሮችን ይምረጡ", picked: "የተመረጡ", clear: "አጽዳ", quick: "ፈጣን ምርጫ", play: "ተጫወት", hits: "ትክክል", win: "አሸንፈዋል", none: "አላሸነፉም", pays: "ክፍያ", drawn: "የወጡ", hitsFor: "የክፍያ ሠንጠረዥ ለ", numbers: "ቁጥሮች" },
};
const POOL = 40;
const MAX_PICKS = 10;
type Row = { hits: number; multiplier: number; chance: number };

export default function KenoGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play: sound } = useSfx();
  const [picks, setPicks] = useState<number[]>([]);
  const [tables, setTables] = useState<Record<string, Row[]> | null>(null);
  const [shown, setShown] = useState<any>(null); // the round whose draw is displayed on the board

  useEffect(() => {
    let live = true;
    api("/games/keno/odds").then((o: any) => { if (live) setTables(o.tables ?? null); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const last = lastOut?.game === "keno" ? lastOut : null;
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) sound("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (last && !busy) { setShown(last); sound(last.multiplier > 0 ? "win" : "lose"); }
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleNumber = (n: number) => {
    if (busy) return;
    setShown(null);
    setPicks((p) => (p.includes(n) ? p.filter((x) => x !== n) : p.length >= MAX_PICKS ? p : [...p, n]));
  };
  const quickPick = () => {
    if (busy) return;
    const pool = Array.from({ length: POOL }, (_, i) => i + 1);
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
    setShown(null);
    setPicks(pool.slice(0, picks.length || 5)); // only the player's choice; the draw is always made by the server
  };
  const play = () => { setShown(null); runBet("/games/keno", { amount, picks: [...picks].sort((a, b) => a - b) }); };

  const drawn: number[] = shown?.drawn ?? [];
  const rows = (tables?.[String(picks.length)] ?? []).filter((r) => r.multiplier > 0);
  const msg = shown
    ? `${shown.hitCount}/${shown.picks.length} ${s.hits} · ${shown.multiplier > 0 ? `${s.win} ${Number(shown.multiplier).toFixed(2)}x` : s.none}`
    : s.pick;

  return (
    <div>
      <div className="b1-head"><span /><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <p className="muted" style={{ textAlign: "center", marginTop: 0 }}><b>{busy ? "…" : msg}</b></p>
      <div className="kn-grid" role="group" aria-label={s.pick}>
        {Array.from({ length: POOL }, (_, i) => i + 1).map((n) => {
          const on = picks.includes(n);
          const isDrawn = drawn.includes(n);
          return (
            <button
              key={n}
              type="button"
              aria-pressed={on}
              aria-label={String(n)}
              className={"kn-tile" + (on ? " on" : "") + (isDrawn ? (on ? " hit" : " drawn") : "")}
              disabled={disabled || busy}
              onClick={() => toggleNumber(n)}
            >
              {n}
            </button>
          );
        })}
      </div>
      <p className="muted" style={{ margin: "4px 0" }}>{s.picked}: {picks.length}/{MAX_PICKS}</p>
      {rows.length > 0 && (
        <div className="kn-pay" aria-label={`${s.hitsFor} ${picks.length} ${s.numbers}`}>
          {rows.map((r) => (
            <span key={r.hits} className={"kn-pay-chip" + (shown && shown.hitCount === r.hits ? " on" : "")}>
              <b>{r.hits}</b> {s.hits}<small>{Number(r.multiplier).toFixed(2)}x</small>
            </span>
          ))}
        </div>
      )}
      <div className="row-wrap" style={{ gap: 8, marginTop: 8 }}>
        <button type="button" className="btn" disabled={disabled || busy} onClick={quickPick}>{s.quick}</button>
        <button type="button" className="btn" disabled={disabled || busy || !picks.length} onClick={() => { setShown(null); setPicks([]); }}>{s.clear}</button>
        <button type="button" className="btn" style={{ flex: 1 }} disabled={disabled || busy || !picks.length || !(amount > 0)} onClick={play}>{s.play}</button>
      </div>
    </div>
  );
}
