"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";
import "./keno-scratch.css";

const TEXT = {
  en: {
    buy: "Buy card", again: "Buy another card", reveal: "Reveal all", prizes: "Match 3 to win",
    win: "You win", lose: "No match this time", tap: "Tap a square to scratch it", hint: "Find 3 matching symbols to win the prize.",
    ready: "Your card is ready. Scratch it!", wait: "Printing card",
  },
  am: {
    buy: "ካርድ ግዛ", again: "ሌላ ካርድ ግዛ", reveal: "ሁሉንም ግለጥ", prizes: "3 ተመሳሳይ ያገናኙ",
    win: "አሸንፈዋል", lose: "በዚህ ጊዜ አልተመሳሰለም", tap: "ለመፋቅ አንድ ካሬ ይንኩ", hint: "ሽልማት ለማግኘት 3 ተመሳሳይ ምልክቶችን ያግኙ።",
    ready: "ካርድዎ ዝግጁ ነው። ይፋቁት!", wait: "ካርድ በማተም ላይ",
  },
};

// Six symbols, drawn as inline SVG (currentColor + the .s0-.s5 colour classes).
function Sym({ i }: { i: number }) {
  const common = { viewBox: "0 0 24 24", "aria-hidden": true as const };
  switch (i) {
    case 0: return <svg {...common}><circle cx="12" cy="12" r="9" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="2" /><path d="M12 7v10M9.5 9.5h4a1.8 1.8 0 010 3.6h-3a1.8 1.8 0 000 3.6h4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
    case 1: return <svg {...common}><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
    case 2: return <svg {...common}><path d="M6 3h12l4 6-10 12L2 9z" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="M2 9h20M9 3l-2 6 5 12 5-12-2-6" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" /></svg>;
    case 3: return <svg {...common}><path d="M12 21s-7.5-4.8-9.6-9.7C.9 7.8 3 4.5 6.5 4.5c2 0 3.7 1.1 5.5 3.2 1.8-2.1 3.5-3.2 5.5-3.2 3.5 0 5.6 3.3 4.1 6.8C19.5 16.2 12 21 12 21z" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
    case 4: return <svg {...common}><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="M5 19h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>;
    default: return <svg {...common}><path d="M13.5 2L5 13.5h6L9.5 22 19 9.5h-6.2z" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>;
  }
}

export default function ScratchGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [prizes, setPrizes] = useState<{ symbol: string; multiplier: number; chance: number }[] | null>(null);
  const [winChance, setWinChance] = useState<number | null>(null);
  const [card, setCard] = useState<any>(null);            // the settled round we are scratching
  const [open, setOpen] = useState<boolean[]>(() => new Array(9).fill(false));
  const done = useRef(false);

  useEffect(() => {
    let live = true;
    api("/games/scratch/odds").then((o: any) => { if (live) { setPrizes(o.prizes); setWinChance(typeof o.winChance === "number" ? o.winChance : null); } }).catch(() => {});
    return () => { live = false; };
  }, []);

  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new settled card arrives: start with every square covered (already uncovered for reduced motion / data saver).
  useEffect(() => {
    if (lastOut?.game !== "scratch" || busy || !Array.isArray(lastOut.grid)) return;
    done.current = false;
    setCard(lastOut);
    setOpen(new Array(9).fill(calm()));
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const allOpen = !!card && open.every(Boolean);
  useEffect(() => {
    if (!card || !allOpen || done.current) return;
    done.current = true;
    play(card.status === "won" ? "win" : card.status === "push" ? "push" : "lose");
    if (card.status === "won") buzz([20, 30, 20]);
  }, [allOpen, card]); // eslint-disable-line react-hooks/exhaustive-deps

  const scratch = (i: number) => {
    if (!card || open[i]) return;
    play("tick", i);
    setOpen((o) => o.map((v, k) => (k === i ? true : v)));
  };
  const revealAll = () => { if (card && !allOpen) { play("tap"); setOpen(new Array(9).fill(true)); } };
  const idx = (sym: string) => Math.max(0, Math.min(5, Number(String(sym).slice(1)) - 1 || 0)); // "s1".."s6" -> 0..5
  const winSym: string | null = card && typeof card.symbol === "string" ? card.symbol : null;
  const grid: (string | null)[] = card ? card.grid : new Array(9).fill(null);

  return (
    <div className="zx">
      <div className="zx-head"><span className="zx-tag">Scratch</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        {allOpen && card && (
          <div className={"zx-banner " + (card.status === "won" ? "win" : card.status === "push" ? "push" : "lose")} role="status">
            <span>{card.status === "won" ? s.win : s.lose}{card.multiplier > 0 && <small>{card.multiplier}x</small>}</span>
            <span className="amt">{money(Number(card.payout ?? 0))}</span>
          </div>
        )}
        <div className="ks-card" role="group" aria-label="Scratch card">
          {grid.map((sym, i) => {
            const isOpen = !!card && open[i];
            const win = allOpen && winSym !== null && sym === winSym;
            return (
              <button key={i} type="button" className={"ks-cell" + (isOpen ? " open" : "") + (win ? " win" : allOpen && winSym !== null ? " dim" : "")}
                disabled={!card || isOpen} aria-label={isOpen && sym !== null ? `${i + 1}` : `${i + 1}`} onClick={() => scratch(i)}>
                {sym !== null && <span className={"s" + idx(sym)} style={{ display: "contents" }}><Sym i={idx(sym)} /></span>}
                {!isOpen && <span className="ks-foil" aria-hidden="true">{busy ? "…" : "?"}</span>}
              </button>
            );
          })}
        </div>
        <p className="zx-note" style={{ textAlign: "center" }}>{busy ? s.wait : card && !allOpen ? s.tap : s.hint}</p>
        {prizes && (
          <>
            <div className="zx-k" style={{ marginBottom: 4 }}>{s.prizes}{winChance !== null ? ` · ${winChance.toFixed(1)}%` : ""}</div>
            <div className="ks-prizes">
              {prizes.map((p) => (
                <div key={p.symbol} className={"ks-pz" + (allOpen && winSym === p.symbol ? " on" : "")}>
                  <span className={"s" + idx(p.symbol)}><Sym i={idx(p.symbol)} /></span><b>{p.multiplier}x</b>
                </div>
              ))}
            </div>
          </>
        )}
        {card && !allOpen && <button type="button" className="zx-ghost" style={{ marginBottom: 8 }} onClick={revealAll}>{s.reveal}</button>}
        <button type="button" className="zx-cta start" disabled={disabled || busy || (!!card && !allOpen) || !(amount > 0)}
          onClick={() => { setCard(null); setOpen(new Array(9).fill(false)); runBet("/games/scratch", { amount }); }}>
          🎟️ {card ? s.again : s.buy}
        </button>
      </div>
    </div>
  );
}
