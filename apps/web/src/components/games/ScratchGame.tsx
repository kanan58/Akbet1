"use client";
import { useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { useOdds, xf } from "./quickKit";
import "./quick.css";

// Symbols are plain emoji (text): nothing to download. Symbol i pays the multiplier prizes[i] sent by the server.
const GLYPHS = ["🍒", "🍋", "🔔", "⭐", "💎", "7️⃣", "👑", "🔥"];

const TEXT = {
  en: {
    size3: "3×3 · match 3", size4: "4×4 · match 4", buy: "Buy card", again: "New card", revealAll: "Reveal all",
    tap: "Tap the tiles to scratch", won: "You won", none: "No match this time", legend: "Prizes",
  },
  am: {
    size3: "3×3 · 3 ያመሳስሉ", size4: "4×4 · 4 ያመሳስሉ", buy: "ካርድ ግዛ", again: "አዲስ ካርድ", revealAll: "ሁሉንም ግለጥ",
    tap: "ለመጨረፍ ሳጥኖቹን ይንኩ", won: "አሸንፈዋል", none: "በዚህ ጊዜ አልተመሳሰለም", legend: "ሽልማቶች",
  },
};

export default function ScratchGame({ amount, busy, disabled, lang, runBet, reloadBalance, onSettled }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const [size, setSize] = useState<3 | 4>(3);
  const [card, setCard] = useState<any>(null);
  const [open, setOpen] = useState<boolean[]>([]);
  const [done, setDone] = useState(true);
  const odds = useOdds<any>("/games/scratch/odds");
  const pending = useRef(false);

  const prizes: number[] = card?.prizes ?? odds?.prizes ?? [];
  const cells = card ? card.grid.length : size * size;

  // The card is already settled on the server when it is bought; revealing is only a view. The balance and the result
  // card are held back until every tile is open (the hub does not show them for Scratch).
  useEffect(() => {
    if (card && !done && open.length && open.every(Boolean)) {
      setDone(true);
      pending.current = false;
      play(card.multiplier > 0 ? "win" : "lose");
      reloadBalance?.();
      onSettled?.();
    }
  }, [open, card, done]);

  // Leaving mid-card must not leave a stale balance on screen.
  useEffect(() => () => { if (pending.current) reloadBalance?.(); }, []);

  const buy = async () => {
    const r = await runBet("/games/scratch", { amount, size });
    if (r?.grid) {
      pending.current = true;
      setCard(r);
      setOpen(new Array(r.grid.length).fill(false));
      setDone(false);
      play("tap");
    }
  };
  const reveal = (i: number) => {
    if (!card || open[i]) return;
    play("tick");
    setOpen((o) => o.map((v, k) => (k === i ? true : v)));
  };
  const revealAll = () => {
    if (!card) return;
    play("tick");
    setOpen(new Array(card.grid.length).fill(true));
  };

  const shownSize: number = card ? card.size : size;
  return (
    <div>
      <div className="qk-bar">
        <span className="muted">{card && !done ? s.tap : ""}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      {(!card || done) && (
        <div className="qk-seg" role="group">
          {([3, 4] as const).map((n) => (
            <button key={n} type="button" className={size === n ? "on" : ""} disabled={busy} onClick={() => setSize(n)}>
              {n === 3 ? s.size3 : s.size4}
            </button>
          ))}
        </div>
      )}

      <div className={"qk-card " + (shownSize === 3 ? "s3" : "s4")}>
        {Array.from({ length: cells }, (_, i) => {
          const isOpen = !!card && !!open[i];
          const sym: number | undefined = card?.grid?.[i];
          const win = done && isOpen && !!card?.winCells?.includes(i);
          const cls = "qk-foil" + (isOpen ? " open" : "") + (win ? " win" : done && isOpen && card?.winSymbol !== null ? " dim" : "");
          return (
            <button key={i} type="button" className={cls} disabled={!card || isOpen} aria-label={isOpen ? String(sym) : "?"} onClick={() => reveal(i)}>
              {isOpen && sym !== undefined ? (
                <>
                  <span className="sym">{GLYPHS[sym]}</span>
                  <span className="val">{prizes[sym] !== undefined ? `${xf(prizes[sym]!)}x` : ""}</span>
                </>
              ) : null}
            </button>
          );
        })}
      </div>

      {card && done && (
        <p className="qk-info">
          <b>{card.multiplier > 0 ? `${s.won} ${xf(card.payout)} (${xf(card.multiplier)}x)` : s.none}</b>
        </p>
      )}

      {prizes.length > 0 && (
        <div className="qk-legend" aria-label={s.legend}>
          {prizes.map((m, i) => <span key={i}>{GLYPHS[i]} {xf(m)}x</span>)}
        </div>
      )}

      <div className="row-wrap" style={{ marginTop: 10 }}>
        {card && !done ? (
          <button type="button" className="btn block" onClick={revealAll}>{s.revealAll}</button>
        ) : (
          <button type="button" className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={buy}>
            🎟️ {card ? s.again : s.buy}
          </button>
        )}
      </div>
    </div>
  );
}
