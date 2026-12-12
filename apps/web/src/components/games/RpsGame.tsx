"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import "./arcade.css";

const TEXT = {
  en: { rock: "Rock", paper: "Paper", scissors: "Scissors", you: "You", house: "House", pick: "Pick one to play", win: "You win", tie: "Tie, stake returned", loss: "House wins", pays: "Win pays" },
  am: { rock: "ድንጋይ", paper: "ወረቀት", scissors: "መቀስ", you: "እርስዎ", house: "ቤቱ", pick: "ለመጫወት ይምረጡ", win: "አሸንፈዋል", tie: "እኩል፣ ውርርዱ ተመልሷል", loss: "ቤቱ አሸነፈ", pays: "ሲያሸንፉ" },
};
const ICON = { rock: "✊", paper: "✋", scissors: "✌️" } as const;
type Pick = keyof typeof ICON;
const PICKS: Pick[] = ["rock", "paper", "scissors"];

export default function RpsGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [win, setWin] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Pick | null>(null);

  useEffect(() => {
    let live = true;
    api("/games/rps/odds").then((o: any) => { if (live) setWin(o.winMultiplier); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const last = lastOut?.game === "rps" ? lastOut : null;
  const play = (pick: Pick) => { setChosen(pick); runBet("/games/rps", { amount, pick }); };
  const msg = last ? (last.result === "win" ? s.win : last.result === "tie" ? s.tie : s.loss) : s.pick;

  return (
    <div>
      <div className={"rps-duel" + (busy ? " busy" : "")}>
        <div><div>{busy ? ICON[chosen ?? "rock"] : last ? ICON[last.pick as Pick] : "❔"}</div><small>{s.you}</small></div>
        <span className="vs">VS</span>
        <div className="rps-h"><div>{busy ? "❔" : last ? ICON[last.house as Pick] : "❔"}</div><small>{s.house}</small></div>
      </div>
      <p className="muted" style={{ textAlign: "center", marginTop: 0 }}>
        <b>{busy ? "…" : msg}</b>{win ? ` · ${s.pays} ${win.toFixed(2)}x` : ""}
      </p>
      <div className="rps-row">
        {PICKS.map((p) => (
          <button key={p} type="button" className="btn rps-btn" disabled={disabled || busy || !(amount > 0)} onClick={() => play(p)}>
            {ICON[p]}<small>{s[p]}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
