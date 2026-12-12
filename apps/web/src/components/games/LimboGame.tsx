"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import "./arcade.css";
import "./batch1.css";

const TEXT = {
  en: { target: "Target multiplier", chance: "Win chance", payout: "Payout on win", roll: "Rolled", play: "Roll", win: "Win if the roll is at least the target" },
  am: { target: "ዒላማ ብዜት", chance: "የማሸነፍ ዕድል", payout: "ሲያሸንፉ የሚከፈል", roll: "የወጣው", play: "አሽከርክር", win: "ውጤቱ ዒላማውን ከደረሰ ያሸንፋሉ" },
};
const PRESETS = [1.5, 2, 3, 5, 10, 50];
const clampTarget = (v: number) => Math.min(100, Math.max(1.1, Math.round(v * 100) / 100));

export default function LimboGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [text, setText] = useState("2.00");
  const [quote, setQuote] = useState<{ chance: number; maxPayout?: number } | null>(null);
  const num = Number(text);
  const valid = Number.isFinite(num) && num >= 1.1 && num <= 100;
  const target = valid ? clampTarget(num) : 0;

  useEffect(() => {
    if (!valid) { setQuote(null); return; }
    let live = true;
    const h = setTimeout(() => {
      api(`/games/limbo/quote?target=${target}`).then((q: any) => { if (live) setQuote(q); }).catch(() => { if (live) setQuote(null); });
    }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [target, valid]);

  const last = lastOut?.game === "limbo" ? lastOut : null;

  // Sounds: a tap when the roll starts, then win or lose when the server answers.
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (last && !busy) play(last.win ? "win" : "lose"); }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps
  const payout = valid ? Math.min(amount * target, quote?.maxPayout ?? Infinity) : 0;

  return (
    <div>
      <div className="b1-head"><span /><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="lb-result">
        <div className={"lb-roll" + (busy ? " busy" : last ? (last.win ? " win" : " lose") : "")}>
          {busy ? "…" : last ? `${Number(last.roll).toFixed(2)}x` : "—"}
        </div>
        <span className="muted">{last ? `${s.roll} · ${s.target}: ${Number(last.target).toFixed(2)}x` : s.win}</span>
      </div>

      <p className="muted" style={{ margin: "0 0 4px" }}>{s.target} (1.10x – 100x)</p>
      <input
        className="input tabular"
        type="number"
        inputMode="decimal"
        min={1.1}
        max={100}
        step="0.01"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => valid && setText(clampTarget(num).toFixed(2))}
      />
      <div className="lb-chips">
        {PRESETS.map((p) => (
          <button key={p} type="button" className={"btn small" + (valid && target === p ? "" : " ghost")} onClick={() => setText(p.toFixed(2))}>{p}x</button>
        ))}
      </div>

      <div className="lb-stats">
        <div className="lb-stat"><small>{s.chance}</small><b className="tabular">{quote ? `${quote.chance}%` : "—"}</b></div>
        <div className="lb-stat"><small>{s.payout}</small><b className="tabular">{valid && amount > 0 ? payout.toFixed(2) : "—"}</b></div>
      </div>

      <button className="btn block" disabled={disabled || busy || !valid || !(amount > 0)} onClick={() => runBet("/games/limbo", { amount, target })}>
        📈 {s.play}
      </button>
    </div>
  );
}
