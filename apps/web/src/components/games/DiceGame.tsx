"use client";
import { useState } from "react";
import type { GameProps } from "./types";

const TEXT = {
  en: { chance: "Win chance", over: "Roll over", under: "Roll under", play: "Play Dice", target: "Target" },
  am: { chance: "የማሸነፍ እድል", over: "ከፍ ይሁን", under: "ዝቅ ይሁን", play: "ዳይስ ተጫወት", target: "ዒላማ" },
};

export default function DiceGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [chance, setChance] = useState(50);
  const [over, setOver] = useState(false);

  const target = over ? 100 - chance : chance;
  const roll = lastOut?.game === "dice" ? Number(lastOut.roll) : null;
  const winPctStart = over ? target : 0;
  const winPctWidth = over ? 100 - target : target;

  return (
    <div>
      <svg viewBox="0 0 300 44" style={{ width: "100%", height: "auto", marginBottom: 8 }} role="img" aria-label="Dice gauge">
        <rect x="6" y="16" width="288" height="14" rx="7" fill="var(--red)" opacity="0.35" />
        <rect
          x={6 + (winPctStart / 100) * 288}
          y="16"
          width={(winPctWidth / 100) * 288}
          height="14"
          rx="7"
          fill="var(--green)"
          opacity="0.85"
        />
        {roll !== null && (
          <g style={{ transition: "transform 0.25s ease" }} transform={`translate(${6 + (roll / 100) * 288}, 0)`}>
            <polygon points="-5,6 5,6 0,14" fill="var(--gold)" />
            <text x="0" y="42" textAnchor="middle" fill="var(--gold)" fontSize="11" fontWeight="700">{roll.toFixed(2)}</text>
          </g>
        )}
      </svg>

      <div className="top" style={{ marginBottom: 4 }}>
        <span className="muted">{s.chance}: <b>{chance}%</b></span>
        <span className="muted">{s.target}: <b>{over ? `≥ ${target}` : `< ${target}`}</b></span>
      </div>
      <input type="range" min={2} max={98} value={chance} onChange={(e) => setChance(Number(e.target.value))} style={{ width: "100%", marginBottom: 8 }} />
      <div className="scroll" style={{ marginBottom: 8 }}>
        {[10, 25, 50, 75].map((c) => (
          <button key={c} type="button" className={"btn small " + (chance === c ? "" : "ghost")} onClick={() => setChance(c)}>{c}%</button>
        ))}
        <button type="button" className={"btn small " + (over ? "" : "ghost")} onClick={() => setOver((v) => !v)}>
          {over ? s.over : s.under}
        </button>
      </div>
      <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={() => runBet("/games/dice", { amount, target, over })}>
        {s.play}
      </button>
    </div>
  );
}
