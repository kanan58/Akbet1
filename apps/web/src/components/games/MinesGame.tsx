"use client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { fmt } from "../../ui";
import { MINE_PRESETS, MINES_TILES, cashValue, clampMines, fmtX } from "./minesMath";
import "./mines.css";

interface MinesProps {
  amount: number;
  mineCount: number;
  setMineCount: (n: number) => void;
  round: string;
  opened: number[];
  mines: number[];
  minesInfo: { multiplier: number; next: number } | null;
  busy: boolean;
  disabled: boolean;
  lang: "en" | "am";
  hit?: number | null;      // the mine that ended the round (null after a cash-out)
  lastOut?: any;            // the server's last answer, used for the end-of-round banner
  onStart: () => Promise<void>;
  onCashout: () => Promise<void>;
  onPick: (tile: number) => Promise<void>;
}

const TEXT = {
  en: {
    mines: "Mines", next: "Next", play: "Start Mines", again: "Play again", cashout: "Cash out",
    current: "Now", payout: "Payout", stake: "Stake", safe: "Safe", mineCount: "Number of mines", safeTiles: "safe tiles",
    openFirst: "Open a tile to unlock cash out.", below: "Below your stake: cashing out now returns less than you bet.",
    boom: "Boom! Mine hit. Stake lost:", cashed: "Cashed out", cleared: "All safe tiles found!",
    tile: "Tile", hidden: "closed", gem: "safe", bomb: "mine",
  },
  am: {
    mines: "ፈንጂዎች", next: "ቀጣይ", play: "ፈንጂ ጀምር", again: "እንደገና ይጫወቱ", cashout: "ገንዘብ ተቀበል",
    current: "አሁን", payout: "ክፍያ", stake: "ውርርድ", safe: "ደህና", mineCount: "የፈንጂ ብዛት", safeTiles: "ደህና ሳጥኖች",
    openFirst: "ገንዘብ ለመቀበል መጀመሪያ አንድ ሳጥን ይክፈቱ።", below: "ከውርርድዎ በታች፦ አሁን ቢቀበሉ ከተወራረዱት ያነሰ ይመለሳል።",
    boom: "ፈንጂ ነካችሁ! የጠፋ ውርርድ፦", cashed: "ተቀብለዋል", cleared: "ሁሉም ደህና ሳጥኖች ተገኝተዋል!",
    tile: "ሳጥን", hidden: "የተዘጋ", gem: "ደህና", bomb: "ፈንጂ",
  },
};

const Gem = () => (
  <svg className="mn-ico" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 3h10l5 6-10 12L2 9z" fill="currentColor" />
    <path d="M2 9h20M7 3l5 6 5-6M12 9v12" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" strokeLinejoin="round" />
  </svg>
);

const Bomb = () => (
  <svg className="mn-ico" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="11" cy="14" r="7" fill="currentColor" />
    <circle cx="8.5" cy="11.5" r="1.8" fill="rgba(255,255,255,0.45)" />
    <path d="M15.5 8.5 18 6M18 3v3M21 6h-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

type Kind = "hidden" | "safe" | "boom" | "mine" | "ghost";

export default function MinesGame({
  amount, mineCount, setMineCount, round, opened, mines, minesInfo,
  busy, disabled, lang, hit = null, lastOut, onStart, onCashout, onPick,
}: MinesProps) {
  const s = TEXT[lang];
  const active = !!round;
  const ended = !round && mines.length > 0;           // the server revealed the board
  const picks = opened.length;
  const safeTotal = MINES_TILES - mineCount;
  const mult = minesInfo?.multiplier ?? 0;
  const next = minesInfo?.next ?? 0;
  const payout = cashValue(amount, mult);
  const below = picks > 0 && payout < amount;

  // multipliers reached in this round (the server only tells us "now" and "next", so the trail is built as picks arrive)
  const [trail, setTrail] = useState<number[]>([]);
  const trailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!round || mult <= 0) return;
    setTrail((t) => (t[t.length - 1] === mult ? t : [...t, mult]));
  }, [round, mult]);
  useEffect(() => { if (!round && mines.length === 0) setTrail([]); }, [round, mines.length]);
  useEffect(() => { const el = trailRef.current; if (el) el.scrollLeft = el.scrollWidth; }, [trail.length]);

  // the tile being opened pulses until the server answers
  const [pending, setPending] = useState<number | null>(null);
  useEffect(() => { if (!busy) setPending(null); }, [busy]);
  const pick = (i: number) => {
    setPending(i);
    if ("vibrate" in navigator) navigator.vibrate(8);
    void onPick(i);
  };
  useEffect(() => {
    if (hit !== null && "vibrate" in navigator) navigator.vibrate([40, 30, 60]);
  }, [hit]);

  // reveal order after the round: every tile that was not opened, one after another (the mine that was hit goes first)
  const sweep = new Map<number, number>();
  if (ended) {
    let n = 0;
    for (let i = 0; i < MINES_TILES; i++) if (!opened.includes(i) && i !== hit) sweep.set(i, ++n);
  }

  const banner = (() => {
    if (!ended) return null;
    if (hit !== null) return { tone: "lose", text: `${s.boom} ${fmt(amount)}` };
    if (lastOut?.game === "mines" && typeof lastOut.payout === "number") {
      return { tone: "win", text: `${lastOut.safe === true ? s.cleared + " " : ""}${s.cashed} ${fmt(lastOut.payout)} · ${fmtX(lastOut.multiplier)}` };
    }
    return null;
  })();

  return (
    <div>
      {banner && <div className={"mn-banner " + banner.tone} role="status">{banner.text}</div>}

      {active ? (
        <div aria-live="polite">
          <div className="mn-hud">
            <div className="mn-stat"><span>{s.current}</span><b>{mult > 0 ? fmtX(mult) : "—"}</b></div>
            <div className="mn-stat nxt"><span>{s.next}</span><b>{fmtX(next)}</b><small>{fmt(cashValue(amount, next))}</small></div>
            <div className={"mn-stat pay" + (below ? " low" : "")}><span>{s.payout}</span><b>{fmt(payout)}</b></div>
          </div>
          <div className="mn-prog" role="progressbar" aria-valuemin={0} aria-valuemax={safeTotal} aria-valuenow={picks}>
            <i style={{ width: `${safeTotal > 0 ? Math.min(100, (picks / safeTotal) * 100) : 0}%` }} />
          </div>
          <div className="mn-meta">
            <span>{s.safe}: {picks}/{safeTotal}</span>
            <span>{s.mines}: {mineCount}</span>
            <span>{s.stake}: {fmt(amount)}</span>
          </div>
          <div className="mn-trail" ref={trailRef}>
            {trail.map((m, i) => <span key={i} className={"mn-step" + (i === trail.length - 1 ? " cur" : "")}>{fmtX(m)}</span>)}
            {next > 0 && <span className="mn-step nx">{fmtX(next)}</span>}
          </div>
          {picks === 0 && <p className="mn-note">{s.openFirst}</p>}
          {below && <p className="mn-note warn">{s.below}</p>}
        </div>
      ) : (
        <div className="mn-setup">
          <div className="mn-label">
            <span>{s.mineCount}</span>
            <b>{mineCount}</b>
            <span className="muted">· {MINES_TILES - mineCount} {s.safeTiles}</span>
          </div>
          <div className="mn-presets" role="group" aria-label={s.mineCount}>
            {MINE_PRESETS.map((n) => (
              <button key={n} type="button" className={"mn-chip" + (mineCount === n ? " on" : "")} aria-pressed={mineCount === n} disabled={busy} onClick={() => setMineCount(n)}>
                {n}
              </button>
            ))}
          </div>
          <input
            className="mn-range"
            type="range"
            min={1}
            max={MINES_TILES - 1}
            value={mineCount}
            disabled={busy}
            aria-label={s.mineCount}
            onChange={(e) => setMineCount(clampMines(Number(e.target.value)))}
          />
        </div>
      )}

      <div className={"mn-board" + (!active && !ended ? " idle" : "")}>
        {Array.from({ length: MINES_TILES }, (_, i) => {
          const isOpen = opened.includes(i);
          const isMine = mines.includes(i);
          const kind: Kind = isOpen ? "safe" : isMine ? (i === hit ? "boom" : "mine") : ended ? "ghost" : "hidden";
          const label = kind === "safe" ? s.gem : kind === "boom" || kind === "mine" ? s.bomb : kind === "ghost" ? s.gem : s.hidden;
          return (
            <button
              key={i}
              type="button"
              disabled={!active || busy || isOpen}
              className={"mn-tile" + (kind !== "hidden" ? " " + kind : "") + (pending === i && busy ? " pend" : "")}
              style={sweep.has(i) ? ({ "--d": `${(sweep.get(i) ?? 0) * 24}ms` } as CSSProperties) : undefined}
              aria-label={`${s.tile} ${i + 1}: ${label}`}
              onClick={() => pick(i)}
            >
              {kind === "safe" || kind === "ghost" ? <Gem /> : kind === "boom" || kind === "mine" ? <Bomb /> : null}
            </button>
          );
        })}
      </div>

      {active ? (
        <button type="button" className={"btn block " + (below ? "ghost" : "green")} disabled={busy || picks === 0} onClick={onCashout}>
          {s.cashout}{picks > 0 ? ` · ${fmt(payout)}` : ""}
        </button>
      ) : (
        <button type="button" className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={onStart}>
          💣 {ended ? s.again : s.play}
        </button>
      )}
    </div>
  );
}
