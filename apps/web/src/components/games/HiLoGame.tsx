"use client";
import { useEffect, useRef } from "react";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { floor2, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";
import "./hilo.css";

const TEXT = {
  en: { start: "Deal first card", higher: "Higher", lower: "Lower", equal: "Equal", skip: "Skip card", skipsLeft: "left", cashout: "CASHOUT", wins: "Wins", mult: "Multiplier", cash: "Cash-out value", hint: "Will the next card be higher or lower? Cash out any time after a win.", lost: "Lost this round", won: "Cashed out", push: "Push, bet returned", next: "Next card is", bet: "Bet", kings: "KINGS HIGH · ACE LOW", hi: "HI", lo: "LO", half: "½", dbl: "2x", max: "Max", chips: "Bet chips", cards: "Dealt cards", startTag: "START", pays: "pays" },
  am: { start: "የመጀመሪያውን ካርድ ስጥ", higher: "ከፍ", lower: "ዝቅ", equal: "እኩል", skip: "ካርድ ዝለል", skipsLeft: "ቀርቷል", cashout: "ተቀበል", wins: "ድሎች", mult: "ብዜት", cash: "የሚቀበሉት", hint: "ቀጣዩ ካርድ ከፍ ወይስ ዝቅ? ካሸነፉ በኋላ በማንኛውም ጊዜ መቀበል ይችላሉ።", lost: "ዙሩን ተሸንፈዋል", won: "ተቀብለዋል", push: "አቻ፣ ውርርዱ ተመልሷል", next: "ቀጣዩ ካርድ", bet: "ውርርድ", kings: "ንጉሥ ከፍ · አሴ ዝቅ", hi: "ከፍ", lo: "ዝቅ", half: "½", dbl: "2x", max: "ሁሉ", chips: "የውርርድ ቺፖች", cards: "የተሰጡ ካርዶች", startTag: "መጀመሪያ", pays: "ይከፍላል" },
};
// 0 spades, 1 hearts, 2 diamonds, 3 clubs. Drawn as SVG, so every phone shows the same suit shapes.
const SUIT_PATH = [
  "M12 2C9 7 3 9.5 3 14a4.5 4.5 0 007.5 3.3C10.2 19.5 9.6 21 8 22h8c-1.6-1-2.2-2.5-2.5-4.7A4.5 4.5 0 0021 14c0-4.5-6-7-9-12z",
  "M12 21s-7-4.6-9.3-9.2C1.2 8.6 3 5 6.4 5c2 0 3.6 1.1 5.6 3.1C14 6.1 15.6 5 17.6 5 21 5 22.8 8.6 21.3 11.8 19 16.4 12 21 12 21z",
  "M12 2l8 10-8 10-8-10z",
  "M12 2a4 4 0 00-3.5 6A4.5 4.5 0 1011 15.6V16c0 2-.6 4-2.5 6h7c-1.9-2-2.5-4-2.5-6v-.4A4.5 4.5 0 1015.5 8 4 4 0 0012 2z",
];
const SUIT_NAME = ["spades", "hearts", "diamonds", "clubs"];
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

/** Casino card for the felt table: glossy face, patterned back, 3D flip when `flip` is set. */
function HlCard({ card, flip, down }: { card?: { rank: number; suit: number } | null; flip?: boolean; down?: boolean }) {
  const c = down || !card ? null : card;
  const face = !!c;
  const red = !!c && (c.suit === 1 || c.suit === 2);
  return (
    <div className={"hl-card" + (red ? " red" : "") + (flip && face ? " flip" : "") + (face ? "" : " down")} role="img" aria-label={c ? `${label(c.rank)} ${SUIT_NAME[c.suit] ?? ""}` : "?"}>
      <div className="hl-in">
        <div className="hl-f">
          {c && (
            <>
              <span className="hl-ix">{label(c.rank)}<Suit suit={c.suit} /></span>
              <span className="hl-mid">{c.rank > 10 && <em>{label(c.rank)}</em>}<Suit suit={c.suit} cls="hl-big" /></span>
              <span className="hl-ix br">{label(c.rank)}<Suit suit={c.suit} /></span>
            </>
          )}
        </div>
        <div className="hl-b"><span>AK</span></div>
      </div>
    </div>
  );
}

interface HiLoProps extends Omit<GameProps, "runBet"> {
  round: any | null;                       // the open round view from the server, or null
  onStart: () => Promise<void>;
  onGuess: (action: "higher" | "lower" | "equal" | "skip") => Promise<void>;
  onCashout: () => Promise<void>;
}

export default function HiLoGame({ amount, busy, disabled, lang, lastOut, round, onStart, onGuess, onCashout, balance, onSelectStake }: HiLoProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();

  // Sounds: card flick for every card dealt, a bell for a correct guess, bust / push / fanfare when the round ends.
  const seen = useRef({ wins: round?.wins ?? 0, cards: round ? (round.cards ?? []).length : 0 });
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };
  useEffect(() => () => { timers.current.forEach(clearTimeout); }, []);
  useEffect(() => {
    const wins = round?.wins ?? 0;
    const cards = (round?.cards ?? []).length;
    if (round && cards > seen.current.cards) {
      play("deal");
      if (wins > seen.current.wins) later(() => play("chime", wins), 280);
    }
    seen.current = { wins: round ? wins : 0, cards: round ? cards : 0 };
  }, [round]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (lastOut?.game !== "hilo" || !lastOut.status || lastOut.status === "open") return;
    if (lastOut.status === "lost") { play("deal"); later(() => play("bust"), 300); }
    else if (lastOut.status === "push") play("push");
    else play("fanfare");
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  // The last open round, so the history strip keeps its win / skip badges after the round ends.
  const lastRound = useRef<any>(null);
  if (round) lastRound.current = round;

  const stripRef = useRef<HTMLUListElement>(null);
  const fin = !round && lastOut?.game === "hilo" && lastOut.status && lastOut.status !== "open" ? lastOut : null;
  const allCards: any[] = round ? round.cards ?? [] : fin?.cards ?? [];
  useEffect(() => {
    const el = stripRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [allCards.length]);

  const open = !!round;
  const cur = open ? round.card : allCards.length ? allCards[allCards.length - 1] : null;
  const opts = open ? round.options ?? {} : {};
  const cash = open ? floor2(round.bet * round.multiplier) : 0;
  const steps: any[] = (open ? round.steps : lastRound.current?.steps) ?? [];

  const hist = allCards.slice(0, -1).map((c, i) => {
    const st = steps.find((x) => x.to === i);
    const badge = !st ? null : st.type === "skip" ? { k: "sk", t: "»" } : st.win ? { k: "ok", t: "✓" } : { k: "no", t: "✗" };
    return { c, i, badge };
  }).slice(-14);

  const bn = balance == null ? null : Number(balance);
  const cap = bn != null && isFinite(bn) ? Math.floor(bn) : null;
  const chipsOff = open || busy || disabled || !onSelectStake;
  const pick = (v: number) => { if (onSelectStake && v >= 1) onSelectStake(v); };

  const zone = (a: "higher" | "lower") => {
    const o = opts[a];
    const on = open && !busy && !!o?.available;
    return (
      <button type="button" className={"hl-zone " + (a === "higher" ? "hi" : "lo")} disabled={!on} onClick={() => onGuess(a)} aria-label={`${s[a]} ${o?.available ? `${o.chance}% ${o.multiplier}x` : ""}`}>
        <span className="hl-zl">{a === "higher" ? "▲ " + s.hi : "▼ " + s.lo}</span>
        <b>{o?.available ? `${o.multiplier}x` : "—"}</b>
        <small>{o?.available ? `${o.chance}%` : " "}</small>
        {o?.available && <i style={{ width: `${Math.min(100, Number(o.chance) || 0)}%` }} />}
      </button>
    );
  };
  const eq = opts.equal;

  return (
    <div className="zx hl">
      <div className="zx-head"><span className="zx-tag">Hi-Lo</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>

      <div className="hl-table">
        <div className="hl-felt">
          <svg className="hl-arc" viewBox="0 0 300 44" aria-label={s.kings}>
            <defs><path id="hlarc" d="M8 40 Q150 -8 292 40" /></defs>
            <text><textPath href="#hlarc" startOffset="50%" textAnchor="middle">{s.kings}</textPath></text>
          </svg>

          {fin && (
            <div className={"hl-banner " + (fin.status === "lost" ? "lose" : fin.status === "push" ? "push" : "win")} role="status">
              <span>{fin.status === "lost" ? s.lost : fin.status === "push" ? s.push : s.won}{typeof fin.multiplier === "number" && fin.multiplier > 0 && fin.status !== "lost" && <small> {fin.multiplier}x</small>}</span>
              <b>{fin.status === "lost" ? "0.00" : money(Number(fin.payout ?? 0))}</b>
            </div>
          )}

          <div className="hl-stage">
            {zone("lower")}
            <div className="hl-mid-col">
              <div className="hl-deal" key={open ? round.cardIndex ?? allCards.length : "f" + allCards.length}>
                <HlCard card={cur} flip down={!cur} />
              </div>
              <button type="button" className="hl-eq" disabled={!open || busy || !eq?.available} onClick={() => onGuess("equal")}>
                = {s.equal}{eq?.available ? ` ${eq.multiplier}x` : ""}
              </button>
            </div>
            {zone("higher")}
          </div>

          {open && (
            <div className="hl-stats" aria-live="polite">
              <span>{s.wins}<b>{round.wins}</b></span>
              <span>{s.mult}<b key={round.multiplier} className="pop">{round.multiplier > 0 ? `${round.multiplier}x` : "1.00x"}</b></span>
              <span>{s.bet}<b>{money(round.bet)}</b></span>
            </div>
          )}

          <ul className="hl-hist" ref={stripRef} aria-label={s.cards}>
            {hist.length === 0 && <li className="hl-h empty">{s.startTag}</li>}
            {hist.map(({ c, i, badge }) => (
              <li key={i} className={"hl-h" + (badge ? " " + badge.k : "")}>
                <div className={"hl-mini" + (c.suit === 1 || c.suit === 2 ? " red" : "")}>{label(c.rank)}<Suit suit={c.suit} /></div>
                {badge && <b className="hl-bd">{badge.t}</b>}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {open ? (
        <div className="hl-ctl">
          <button type="button" className="hl-skip" disabled={busy || round.skipsLeft <= 0} onClick={() => onGuess("skip")}>⏭ {s.skip} <small>({round.skipsLeft} {s.skipsLeft})</small></button>
          <button type="button" className={"hl-cash" + (round.canCashout && !busy ? " live" : "")} disabled={busy || !round.canCashout} onClick={onCashout}>
            <span>{s.cashout}</span>
            <b>{round.canCashout ? money(cash) : "0.00"}</b>
          </button>
        </div>
      ) : (
        <div className="hl-ctl col">
          <div className="hl-rack" role="group" aria-label={s.chips}>
            <button type="button" className="hl-chip c1" disabled={chipsOff || amount < 2} onClick={() => pick(Math.max(1, Math.floor(amount / 2)))}><span>{s.half}</span></button>
            <button type="button" className="hl-chip c2" disabled={chipsOff || !(amount > 0)} onClick={() => pick(cap != null ? Math.max(1, Math.min(amount * 2, cap)) : amount * 2)}><span>{s.dbl}</span></button>
            <button type="button" className="hl-chip c3" disabled={chipsOff || cap == null || cap < 1} onClick={() => cap != null && pick(cap)}><span>{s.max}</span></button>
            <div className="hl-stake"><small>{s.bet}</small><b>{money(amount)}</b></div>
          </div>
          <p className="hl-note">{s.hint}</p>
          <button type="button" className="hl-deal-btn" disabled={disabled || busy || !(amount > 0)} onClick={onStart}>🃏 {s.start}</button>
        </div>
      )}
    </div>
  );
}
