"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import "./arcade.css";
import "./batch1.css";

const TEXT = {
  en: { rock: "Rock", paper: "Paper", scissors: "Scissors", you: "You", house: "House", pick: "Pick one to play", win: "You win", tie: "Tie, stake returned", loss: "House wins", pays: "Win pays" },
  am: { rock: "ድንጋይ", paper: "ወረቀት", scissors: "መቀስ", you: "እርስዎ", house: "ቤቱ", pick: "ለመጫወት ይምረጡ", win: "አሸንፈዋል", tie: "እኩል፣ ውርርዱ ተመልሷል", loss: "ቤቱ አሸነፈ", pays: "ሲያሸንፉ" },
};
type Pick = "rock" | "paper" | "scissors";
const PICKS: Pick[] = ["rock", "paper", "scissors"];

// Crisp inline SVG icons (no emoji fonts needed). They use currentColor and the size of the surrounding text.
function Icon({ pick }: { pick: Pick }) {
  if (pick === "rock")
    return <svg className="rps-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3.5l6-.5 5 3.5 2 6-2.5 6.5-6 3-6-1.5L3 13l1.5-6.5z" fill="currentColor" fillOpacity=".25" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="M8 3.5l3 5 5-1.5M11 8.5l-1 6 5.5 1.5M4.5 6.5L10 14.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>;
  if (pick === "paper")
    return <svg className="rps-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" fill="currentColor" fillOpacity=".15" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="M14 3v4h4M9 12h6M9 15.5h6M9 19h4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return <svg className="rps-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" strokeWidth="1.7" /><circle cx="18" cy="18" r="3" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M8.2 15.8L18.5 3M15.8 15.8L5.5 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>;
}
const Unknown = () => <span className="rps-ico" style={{ textAlign: "center", lineHeight: 1 }}>?</span>;

export default function RpsGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play: sound } = useSfx();
  const [win, setWin] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Pick | null>(null);

  useEffect(() => {
    let live = true;
    api("/games/rps/odds").then((o: any) => { if (live) setWin(o.winMultiplier); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const last = lastOut?.game === "rps" ? lastOut : null;
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) sound("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (last && !busy) sound(last.result === "win" ? "win" : last.result === "tie" ? "push" : "lose"); }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps
  const play = (pick: Pick) => { setChosen(pick); runBet("/games/rps", { amount, pick }); };
  const msg = last ? (last.result === "win" ? s.win : last.result === "tie" ? s.tie : s.loss) : s.pick;

  return (
    <div>
      <div className="b1-head"><span /><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className={"rps-duel" + (busy ? " busy" : "")}>
        <div><div>{busy ? <Icon pick={chosen ?? "rock"} /> : last ? <Icon pick={last.pick as Pick} /> : <Unknown />}</div><small>{s.you}</small></div>
        <span className="vs">VS</span>
        <div className="rps-h"><div>{!busy && last ? <Icon pick={last.house as Pick} /> : <Unknown />}</div><small>{s.house}</small></div>
      </div>
      <p className="muted" style={{ textAlign: "center", marginTop: 0 }}>
        <b>{busy ? "…" : msg}</b>{win ? ` · ${s.pays} ${win.toFixed(2)}x` : ""}
      </p>
      <div className="rps-row">
        {PICKS.map((p) => (
          <button key={p} type="button" className="btn rps-btn" disabled={disabled || busy || !(amount > 0)} onClick={() => play(p)}>
            <Icon pick={p} /><small>{s[p]}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
