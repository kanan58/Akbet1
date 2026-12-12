"use client";
import { useEffect, useRef } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { floor2, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";

const TEXT = {
  en: { start: "Deal first card", higher: "Higher", lower: "Lower", equal: "Equal", skip: "Skip card", skipsLeft: "left", cashout: "CASH OUT", wins: "Wins", mult: "Multiplier", cash: "Cash-out value", hint: "Will the next card be higher or lower? Cash out any time after a win.", lost: "Lost this round", won: "Cashed out", push: "Push, bet returned", next: "Next card is", bet: "Bet" },
  am: { start: "የመጀመሪያውን ካርድ ስጥ", higher: "ከፍ", lower: "ዝቅ", equal: "እኩል", skip: "ካርድ ዝለል", skipsLeft: "ቀርቷል", cashout: "ገንዘብ ተቀበል", wins: "ድሎች", mult: "ብዜት", cash: "የሚቀበሉት", hint: "ቀጣዩ ካርድ ከፍ ወይስ ዝቅ? ካሸነፉ በኋላ በማንኛውም ጊዜ መቀበል ይችላሉ።", lost: "ዙሩን ተሸንፈዋል", won: "ተቀብለዋል", push: "አቻ፣ ውርርዱ ተመልሷል", next: "ቀጣዩ ካርድ", bet: "ውርርድ" },
};
// 0 spades, 1 hearts, 2 diamonds, 3 clubs. Drawn as SVG, so every phone shows the same suit shapes.
const SUIT_PATH = [
  "M12 2C9 7 3 9.5 3 14a4.5 4.5 0 007.5 3.3C10.2 19.5 9.6 21 8 22h8c-1.6-1-2.2-2.5-2.5-4.7A4.5 4.5 0 0021 14c0-4.5-6-7-9-12z",
  "M12 21s-7-4.6-9.3-9.2C1.2 8.6 3 5 6.4 5c2 0 3.6 1.1 5.6 3.1C14 6.1 15.6 5 17.6 5 21 5 22.8 8.6 21.3 11.8 19 16.4 12 21 12 21z",
  "M12 2l8 10-8 10-8-10z",
  "M12 2a4 4 0 00-3.5 6A4.5 4.5 0 1011 15.6V16c0 2-.6 4-2.5 6h7c-1.9-2-2.5-4-2.5-6v-.4A4.5 4.5 0 1015.5 8 4 4 0 0012 2z",
];
const label = (r: number) => (r === 1 ? "A" : r === 11 ? "J" : r === 12 ? "Q" : r === 13 ? "K" : String(r));
const Suit = ({ suit, cls }: { suit: number; cls?: string }) => (
  <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d={SUIT_PATH[suit] ?? SUIT_PATH[0]} fill="currentColor" /></svg>
);

/** A playing card in pure CSS and SVG. `small` is the compact version used for the trail. Also used by other screens. */
export function PlayingCard({ rank, suit, small, flip }: { rank: number; suit: number; small?: boolean; flip?: boolean }) {
  const red = suit === 1 || suit === 2;
  const cls = "zx-card" + (red ? " red" : "") + (small ? " sm" : "") + (flip ? " flip" : "");
  if (small) return <div className={cls}>{label(rank)}<Suit suit={suit} /></div>;
  return (
    <div className={cls} aria-label={`${label(rank)}`}>
      <span className="zx-cidx">{label(rank)}<Suit suit={suit} /></span>
      <Suit suit={suit} cls="big" />
      <span className="zx-cidx br">{label(rank)}<Suit suit={suit} /></span>
    </div>
  );
}

interface HiLoProps extends Omit<GameProps, "runBet"> {
  round: any | null;                       // the open round view from the server, or null
  onStart: () => Promise<void>;
  onGuess: (action: "higher" | "lower" | "equal" | "skip") => Promise<void>;
  onCashout: () => Promise<void>;
}

export default function HiLoGame({ amount, busy, disabled, lang, lastOut, round, onStart, onGuess, onCashout }: HiLoProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();

  // Sounds: a rising note for each correct guess, a tap for a skipped card, then win / lose / push when the round ends.
  const seen = useRef({ wins: 0, cards: 0 });
  useEffect(() => {
    const wins = round?.wins ?? 0;
    const cards = (round?.cards ?? []).length;
    if (round && wins > seen.current.wins) play("gem", wins);
    else if (round && cards > seen.current.cards && seen.current.cards > 0) play("tap");
    seen.current = { wins: round ? wins : 0, cards: round ? cards : 0 };
  }, [round]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lastOut?.game !== "hilo" || !lastOut.status || lastOut.status === "open") return;
    play(lastOut.status === "lost" ? "lose" : lastOut.status === "push" ? "push" : "win");
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const bar = <div className="zx-head"><span className="zx-tag">Hi-Lo</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>;

  // finished round: show the last card dealt and the result
  const fin = lastOut?.game === "hilo" && lastOut.status && lastOut.status !== "open" ? lastOut : null;

  if (!round) {
    const fc: any[] = fin?.cards ?? [];
    const lastCard = fc.length ? fc[fc.length - 1] : null;
    return (
      <div className="zx">
        {bar}
        <div className="zx-panel">
          {fin && (
            <div className={"zx-banner " + (fin.status === "lost" ? "lose" : fin.status === "push" ? "push" : "win")} role="status">
              <span>{fin.status === "lost" ? s.lost : fin.status === "push" ? s.push : s.won}{typeof fin.multiplier === "number" && fin.multiplier > 0 && fin.status !== "lost" && <small>{fin.multiplier}x</small>}</span>
              <span className="amt">{fin.status === "lost" ? "0.00" : money(Number(fin.payout ?? 0))}</span>
            </div>
          )}
          <div className="zx-felt">
            {lastCard ? <PlayingCard rank={lastCard.rank} suit={lastCard.suit} /> : <div className="zx-card back"><span>?</span></div>}
          </div>
          <p className="zx-note" style={{ textAlign: "center" }}>{s.hint}</p>
          <button type="button" className="zx-cta start" disabled={disabled || busy || !(amount > 0)} onClick={onStart}>🃏 {s.start}</button>
        </div>
      </div>
    );
  }

  const cards: any[] = round.cards ?? [];
  const prev = cards.slice(0, -1).slice(-7);
  const cur = round.card;
  const opts = round.options ?? {};
  const cash = floor2(round.bet * round.multiplier);

  return (
    <div className="zx">
      {bar}
      <div className="zx-panel">
        <div className="zx-bar" aria-live="polite">
          <div>
            <div className="zx-k">{s.mult}</div>
            <div key={round.multiplier} className={"zx-v " + (round.multiplier > 0 ? "em pop" : "dim")}>{round.multiplier > 0 ? `${round.multiplier}x` : "1.00x"}</div>
          </div>
          <div className="zx-right">
            <div className="zx-k">{s.cash}</div>
            <div key={cash} className={"zx-v " + (round.canCashout ? "pop" : "dim")}>{round.canCashout ? money(cash) : "0.00"}</div>
          </div>
          <div className="zx-sub"><span>{s.wins}: <b>{round.wins}</b></span><span>{s.bet}: <b>{money(round.bet)}</b></span></div>
        </div>

        <div className="zx-felt">
          <div className="zx-trail">{prev.map((c, i) => <PlayingCard key={i} rank={c.rank} suit={c.suit} small />)}</div>
          <PlayingCard key={round.cardIndex ?? cards.length} rank={cur.rank} suit={cur.suit} flip />
        </div>

        <div className="zx-acts">
          {(["higher", "lower", "equal"] as const).map((a) => {
            const o = opts[a];
            return (
              <button key={a} type="button" className={"zx-act " + (a === "higher" ? "up" : a === "lower" ? "down" : "eq")} disabled={busy || !o?.available} onClick={() => onGuess(a)}>
                <span>{a === "higher" ? "▲ " : a === "lower" ? "▼ " : "＝ "}{s[a]}</span>
                <small>{o?.available ? `${o.chance}% · ${o.multiplier}x` : "—"}</small>
                {o?.available && <i style={{ width: `${Math.min(100, Number(o.chance) || 0)}%` }} />}
              </button>
            );
          })}
        </div>

        <div className="zx-two">
          <button type="button" className="zx-ghost" disabled={busy || round.skipsLeft <= 0} onClick={() => onGuess("skip")}>⏭ {s.skip} ({round.skipsLeft} {s.skipsLeft})</button>
          <button type="button" className={"zx-cta" + (round.canCashout && !busy ? " live" : "")} disabled={busy || !round.canCashout} onClick={onCashout}>
            {s.cashout}{round.canCashout ? ` · ${money(cash)}` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}
