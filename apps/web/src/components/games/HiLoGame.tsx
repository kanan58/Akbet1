"use client";
import { useEffect, useRef } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import "./arcade.css";
import "./batch1.css";

const TEXT = {
  en: { start: "Deal first card", higher: "Higher", lower: "Lower", equal: "Equal", skip: "Skip card", skipsLeft: "skips left", cashout: "Cash out", wins: "Wins", mult: "Multiplier", hint: "Will the next card be higher or lower? Cash out any time after a win." },
  am: { start: "የመጀመሪያውን ካርድ ስጥ", higher: "ከፍ", lower: "ዝቅ", equal: "እኩል", skip: "ካርድ ዝለል", skipsLeft: "ዝላይ ቀርቷል", cashout: "ገንዘብ ተቀበል", wins: "ድሎች", mult: "ብዜት", hint: "ቀጣዩ ካርድ ከፍ ወይስ ዝቅ? ካሸነፉ በኋላ በማንኛውም ጊዜ መቀበል ይችላሉ።" },
};
// 0 spades, 1 hearts, 2 diamonds, 3 clubs. Drawn as SVG, so every phone shows the same suit shapes.
const SUIT_PATH = [
  "M12 2C9 7 3 9.5 3 14a4.5 4.5 0 007.5 3.3C10.2 19.5 9.6 21 8 22h8c-1.6-1-2.2-2.5-2.5-4.7A4.5 4.5 0 0021 14c0-4.5-6-7-9-12z",
  "M12 21s-7-4.6-9.3-9.2C1.2 8.6 3 5 6.4 5c2 0 3.6 1.1 5.6 3.1C14 6.1 15.6 5 17.6 5 21 5 22.8 8.6 21.3 11.8 19 16.4 12 21 12 21z",
  "M12 2l8 10-8 10-8-10z",
  "M12 2a4 4 0 00-3.5 6A4.5 4.5 0 1011 15.6V16c0 2-.6 4-2.5 6h7c-1.9-2-2.5-4-2.5-6v-.4A4.5 4.5 0 1015.5 8 4 4 0 0012 2z",
];
const label = (r: number) => (r === 1 ? "A" : r === 11 ? "J" : r === 12 ? "Q" : r === 13 ? "K" : String(r));

export function PlayingCard({ rank, suit, small }: { rank: number; suit: number; small?: boolean }) {
  const red = suit === 1 || suit === 2;
  return <div className={"pcard" + (red ? " red" : "") + (small ? " sm" : "")}>{label(rank)}<svg className="suit" viewBox="0 0 24 24" aria-hidden="true"><path d={SUIT_PATH[suit] ?? SUIT_PATH[0]} fill="currentColor" /></svg></div>;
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

  const bar = <div className="b1-head"><span className="muted" /><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>;

  if (!round) {
    return (
      <div>
        {bar}
        <div className="hl-table"><div className="pcard">?</div></div>
        <p className="muted" style={{ textAlign: "center" }}>{s.hint}</p>
        <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={onStart}>🃏 {s.start}</button>
      </div>
    );
  }

  const cards: any[] = round.cards ?? [];
  const prev = cards.slice(0, -1).slice(-7);
  const cur = round.card;
  const opts = round.options ?? {};
  const cash = Math.floor(round.bet * round.multiplier * 100 + 1e-9) / 100;

  return (
    <div>
      {bar}
      <div className="hl-strip">{prev.map((c, i) => <PlayingCard key={i} rank={c.rank} suit={c.suit} small />)}</div>
      <div className="hl-table"><PlayingCard rank={cur.rank} suit={cur.suit} /></div>
      <div className="hl-info">
        <span className="muted">{s.wins}: <b className="tabular">{round.wins}</b></span>
        <span className="muted">{s.mult}: <b className="tabular">{round.multiplier > 0 ? `${round.multiplier}x` : "—"}</b></span>
      </div>
      <div className="hl-actions">
        {(["higher", "lower", "equal"] as const).map((a) => (
          <button key={a} type="button" className="btn" disabled={busy || !opts[a]?.available} onClick={() => onGuess(a)}>
            {a === "higher" ? "▲ " : a === "lower" ? "▼ " : "＝ "}{s[a]}
            <small className="tabular">{opts[a]?.available ? `${opts[a].chance}% · ${opts[a].multiplier}x` : "—"}</small>
          </button>
        ))}
      </div>
      <div className="grid2 hl-bottom">
        <button type="button" className="btn ghost" disabled={busy || round.skipsLeft <= 0} onClick={() => onGuess("skip")}>⏭ {s.skip} ({round.skipsLeft} {s.skipsLeft})</button>
        <button type="button" className="btn green" disabled={busy || !round.canCashout} onClick={onCashout}>💰 {s.cashout}{round.canCashout ? ` ${cash.toFixed(2)}` : ""}</button>
      </div>
    </div>
  );
}
