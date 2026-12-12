"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";

const TEXT = {
  en: { target: "Target multiplier", chance: "Win chance", payout: "Payout on win", roll: "Rolled", play: "Roll", win: "Win if the roll is at least the target", rolling: "Rolling", won: "WIN", lost: "MISS" },
  am: { target: "ዒላማ ብዜት", chance: "የማሸነፍ ዕድል", payout: "ሲያሸንፉ የሚከፈል", roll: "የወጣው", play: "አሽከርክር", win: "ውጤቱ ዒላማውን ከደረሰ ያሸንፋሉ", rolling: "በማሽከርከር ላይ", won: "አሸነፉ", lost: "ሳቱ" },
};
const PRESETS = [1.5, 2, 3, 5, 10, 50];
const MIN = 1.1, MAX = 100;
const clampTarget = (v: number) => Math.min(MAX, Math.max(MIN, Math.round(v * 100) / 100));
// The slider moves on a log scale so 1.1x-10x gets as much room as 10x-100x.
const toPos = (t: number) => Math.round((Math.log(t / MIN) / Math.log(MAX / MIN)) * 1000);
const fromPos = (p: number) => clampTarget(MIN * Math.pow(MAX / MIN, p / 1000));

export default function LimboGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [text, setText] = useState("2.00");
  const [quote, setQuote] = useState<{ chance: number; maxPayout?: number } | null>(null);
  const [shown, setShown] = useState<number | null>(null);    // number on the screen while counting up
  const [hist, setHist] = useState<{ roll: number; win: boolean }[]>([]);
  const num = Number(text);
  const valid = Number.isFinite(num) && num >= MIN && num <= MAX;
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

  // A tap sound when the roll starts.
  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the server answers: count up to the roll (skipped for reduced motion / data saver), then sound, haptics and history.
  const raf = useRef(0);
  useEffect(() => {
    if (!last || busy) return;
    const end = Number(last.roll);
    if (!Number.isFinite(end)) return;
    const done = () => {
      setShown(end);
      play(last.win ? "win" : "lose");
      buzz(last.win ? [20, 30, 20] : 40);
      setHist((h) => [{ roll: end, win: !!last.win }, ...h].slice(0, 8));
    };
    if (calm() || end <= 1.01) { done(); return; }
    const t0 = performance.now();
    const dur = Math.min(900, 350 + Math.log10(end) * 300);
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      setShown(1 + (end - 1) * e);
      if (p < 1) raf.current = requestAnimationFrame(step); else done();
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const counting = shown !== null && last && Math.abs(shown - Number(last.roll)) > 0.004;
  const payout = valid ? Math.min(amount * target, quote?.maxPayout ?? Infinity) : 0;
  const rollCls = busy ? " wait" : last ? (counting ? " run" : last.win ? " win" : " lose") : "";

  return (
    <div className="zx">
      <div className="zx-head"><span className="zx-tag">Limbo</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        <div className="zx-screen" aria-live="polite">
          <div className={"zx-roll" + rollCls}>
            {busy ? "…" : last && shown !== null ? `${shown.toFixed(2)}x` : last ? `${Number(last.roll).toFixed(2)}x` : "—"}
          </div>
          <p className="zx-note">
            {busy ? s.rolling : last && !counting ? `${last.win ? s.won : s.lost} · ${s.roll} vs ${Number(last.target).toFixed(2)}x` : s.win}
          </p>
        </div>

        {hist.length > 0 && (
          <div className="zx-hist" aria-hidden="true">
            {hist.map((h, i) => <span key={i} className={"zx-pill " + (h.win ? "w" : "l")}>{h.roll.toFixed(2)}x</span>)}
          </div>
        )}

        <div className="zx-rowtxt"><span>{s.target}</span><b>{valid ? `${target.toFixed(2)}x` : "—"}</b></div>
        <input className="zx-range" type="range" min={0} max={1000} value={valid ? toPos(target) : 0} onChange={(e) => setText(fromPos(Number(e.target.value)).toFixed(2))} aria-label={s.target} />
        <input
          className={"zx-input" + (valid ? "" : " bad")}
          type="number" inputMode="decimal" min={MIN} max={MAX} step="0.01"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => valid && setText(clampTarget(num).toFixed(2))}
          aria-label={s.target}
        />
        <div className="zx-chips">
          {PRESETS.map((p) => (
            <button key={p} type="button" className={"zx-chip" + (valid && target === p ? " on" : "")} onClick={() => { play("tick"); setText(p.toFixed(2)); }}>{p}x</button>
          ))}
        </div>

        <div className="zx-stats">
          <div className="zx-stat">
            <span className="zx-k">{s.chance}</span><b>{quote ? `${quote.chance}%` : "—"}</b>
            <div className="zx-chancebar"><i style={{ width: `${quote ? Math.min(100, quote.chance) : 0}%` }} /></div>
          </div>
          <div className="zx-stat"><span className="zx-k">{s.payout}</span><b className="em">{valid && amount > 0 ? money(payout) : "—"}</b></div>
        </div>

        <button type="button" className="zx-cta start" disabled={disabled || busy || !valid || !(amount > 0)} onClick={() => runBet("/games/limbo", { amount, target })}>
          📈 {s.play}
        </button>
      </div>
    </div>
  );
}
