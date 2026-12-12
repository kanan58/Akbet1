"use client";
import type { GameProps } from "./types";
import "./arcade.css";

const TEXT = {
  en: { start: "Deal first card", higher: "Higher", lower: "Lower", equal: "Equal", skip: "Skip card", skipsLeft: "skips left", cashout: "Cash out", wins: "Wins", mult: "Multiplier", hint: "Will the next card be higher or lower? Cash out any time after a win." },
  am: { start: "የመጀመሪያውን ካርድ ስጥ", higher: "ከፍ", lower: "ዝቅ", equal: "እኩል", skip: "ካርድ ዝለል", skipsLeft: "ዝላይ ቀርቷል", cashout: "ገንዘብ ተቀበል", wins: "ድሎች", mult: "ብዜት", hint: "ቀጣዩ ካርድ ከፍ ወይስ ዝቅ? ካሸነፉ በኋላ በማንኛውም ጊዜ መቀበል ይችላሉ።" },
};
const SUITS = ["♠", "♥", "♦", "♣"];
const label = (r: number) => (r === 1 ? "A" : r === 11 ? "J" : r === 12 ? "Q" : r === 13 ? "K" : String(r));

export function PlayingCard({ rank, suit, small }: { rank: number; suit: number; small?: boolean }) {
  const red = suit === 1 || suit === 2;
  return <div className={"pcard" + (red ? " red" : "") + (small ? " sm" : "")}>{label(rank)}<span>{SUITS[suit] ?? "♠"}</span></div>;
}

interface HiLoProps extends Omit<GameProps, "runBet"> {
  round: any | null;                       // the open round view from the server, or null
  onStart: () => Promise<void>;
  onGuess: (action: "higher" | "lower" | "equal" | "skip") => Promise<void>;
  onCashout: () => Promise<void>;
}

export default function HiLoGame({ amount, busy, disabled, lang, round, onStart, onGuess, onCashout }: HiLoProps) {
  const s = TEXT[lang];

  if (!round) {
    return (
      <div>
        <div className="hl-table"><div className="pcard">?<span>♠</span></div></div>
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
      <div className="hl-strip">{prev.map((c, i) => <PlayingCard key={i} rank={c.rank} suit={c.suit} small />)}</div>
      <div className="hl-table"><PlayingCard rank={cur.rank} suit={cur.suit} /></div>
      <div className="hl-info">
        <span className="muted">{s.wins}: <b className="tabular">{round.wins}</b></span>
        <span className="muted">{s.mult}: <b className="tabular">{round.multiplier > 0 ? `${round.multiplier}x` : "—"}</b></span>
      </div>
      <div className="hl-actions">
        {(["higher", "lower", "equal"] as const).map((a) => (
          <button key={a} type="button" className="btn" disabled={busy || !opts[a]?.available} onClick={() => onGuess(a)}>
            {a === "higher" ? "⬆️ " : a === "lower" ? "⬇️ " : "🟰 "}{s[a]}
            <small className="tabular">{opts[a]?.available ? `${opts[a].chance}% · ${opts[a].multiplier}x` : "—"}</small>
          </button>
        ))}
      </div>
      <div className="grid2">
        <button type="button" className="btn ghost" disabled={busy || round.skipsLeft <= 0} onClick={() => onGuess("skip")}>⏭ {s.skip} ({round.skipsLeft} {s.skipsLeft})</button>
        <button type="button" className="btn green" disabled={busy || !round.canCashout} onClick={onCashout}>💰 {s.cashout}{round.canCashout ? ` ${cash.toFixed(2)}` : ""}</button>
      </div>
    </div>
  );
}
