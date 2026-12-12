"use client";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, floor2, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";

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
  /** The last server answer. Its `hit` field is the tile that exploded. */
  lastOut?: any;
  onStart: () => Promise<void>;
  onCashout: () => Promise<void>;
  onPick: (tile: number) => Promise<void>;
}

const TEXT = {
  en: {
    mines: "Mines", mult: "Multiplier", cash: "Cash-out value", next: "Next", bet: "Bet", safe: "Safe found",
    play: "Start Mines", cashout: "CASH OUT", pickFirst: "Open a tile to unlock cash out",
    hint: "More mines = bigger multiplier and bigger risk.", count: "Mines on the board",
    low: "Low risk", med: "Medium risk", high: "High risk", ext: "Extreme risk",
    boom: "Boom! You hit a mine", cashed: "Cashed out", cleared: "Board cleared", lost: "Lost", won: "Won",
  },
  am: {
    mines: "ፈንጂዎች", mult: "ብዜት", cash: "የሚቀበሉት", next: "ቀጣይ", bet: "ውርርድ", safe: "ያገኙት ደህና",
    play: "ፈንጂ ጀምር", cashout: "ገንዘብ ተቀበል", pickFirst: "ለመቀበል አንድ ሳጥን ይክፈቱ",
    hint: "ብዙ ፈንጂ = ትልቅ ብዜት፣ ትልቅ አደጋ።", count: "በሰሌዳው ላይ ያሉ ፈንጂዎች",
    low: "ዝቅተኛ አደጋ", med: "መካከለኛ አደጋ", high: "ከፍተኛ አደጋ", ext: "እጅግ ከፍተኛ አደጋ",
    boom: "ቡም! ፈንጂ መቱ", cashed: "ተቀብለዋል", cleared: "ሰሌዳው ተጠርጓል", lost: "ተሸንፈዋል", won: "አሸንፈዋል",
  },
};
const MINE_CHIPS = [1, 3, 5, 10, 15, 24];
const risk = (m: number) => (m <= 3 ? "low" : m <= 8 ? "med" : m <= 15 ? "high" : "ext") as "low" | "med" | "high" | "ext";

const Gem = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12l4 6-10 12L2 9l4-6z" fill="currentColor" fillOpacity=".3" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M2 9h20M9 3l-2 6 5 12 5-12-2-6" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" /></svg>
);
const Bomb = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="14" r="7" fill="currentColor" /><path d="M15.5 8.5L19 5M18 3l3 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" /><circle cx="8.5" cy="11.5" r="1.8" fill="#fff" fillOpacity=".45" /></svg>
);

export default function MinesGame({
  amount, mineCount, setMineCount, round, opened, mines, minesInfo,
  busy, disabled, lang, lastOut, onStart, onCashout, onPick,
}: MinesProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();

  // Sounds and haptics. The tile the player tapped last is the fallback for finding the mine that was hit.
  const lastTap = useRef<number | null>(null);
  const prevOpened = useRef(opened.length);
  const prevMines = useRef(mines.length);
  useEffect(() => {
    if (opened.length === prevOpened.current + 1) { play("gem", opened.length); buzz(12); }
    prevOpened.current = opened.length;
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mines.length > 0 && prevMines.current === 0) {
      const hitMine = lastTap.current !== null && !opened.includes(lastTap.current);
      play(hitMine ? "boom" : "win");
      buzz(hitMine ? [40, 40, 90] : [20, 30, 20]);
    }
    prevMines.current = mines.length;
  }, [mines]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => { lastTap.current = null; play("tap"); return onStart(); };
  const cash = () => { lastTap.current = null; return onCashout(); };
  const pick = (i: number) => { lastTap.current = i; return onPick(i); };
  const chooseCount = (n: number) => { if (n !== mineCount) play("tick"); setMineCount(n); };

  const live = !!round;
  const ended = !round && mines.length > 0;
  const mult = minesInfo && minesInfo.multiplier > 0 ? minesInfo.multiplier : 0;
  const potential = mult > 0 ? floor2(amount * mult) : 0;
  const safeTotal = 25 - mineCount;
  const out = lastOut?.game === "mines" ? lastOut : null;
  const hitTile: number | null =
    ended && out?.status === "lost" && typeof out.hit === "number" ? out.hit
    : ended && lastTap.current !== null && !opened.includes(lastTap.current) ? lastTap.current : null;
  const lost = ended && hitTile !== null;
  const rk = risk(mineCount);

  let banner: ReactNode = null;
  if (ended && out && out.status && out.status !== "open") {
    const won = out.status === "won";
    const cleared = out.safe === true;
    banner = (
      <div className={"zx-banner " + (lost ? "lose" : won ? "win" : "push")} role="status">
        <span>
          {lost ? s.boom : cleared ? s.cleared : won ? s.cashed : s.lost}
          {typeof out.multiplier === "number" && out.multiplier > 0 && !lost && <small>{out.multiplier}x</small>}
        </span>
        <span className="amt">{lost ? "0.00" : money(Number(out.payout ?? 0))}</span>
      </div>
    );
  }

  return (
    <div className="zx">
      <div className="zx-head">
        <span className="zx-tag"><i className={"zx-dot " + (rk === "low" ? "" : rk)} />{s.mines} <b>{mineCount}</b></span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="zx-panel">
        <div className="zx-bar" aria-live="polite">
          <div>
            <div className="zx-k">{s.mult}</div>
            <div key={mult} className={"zx-v " + (mult > 0 ? "em pop" : "dim")}>{mult > 0 ? `${mult}x` : "1.00x"}</div>
          </div>
          <div className="zx-right">
            <div className="zx-k">{s.cash}</div>
            <div key={potential} className={"zx-v " + (potential > 0 ? "pop" : "dim")}>{potential > 0 ? money(potential) : "0.00"}</div>
          </div>
          <div className="zx-meter" aria-hidden="true"><i style={{ width: `${(opened.length / safeTotal) * 100}%` }} /></div>
          <div className="zx-sub">
            <span>{s.safe}: <b>{opened.length}/{safeTotal}</b></span>
            {live && minesInfo ? <span>{s.next}: <b>{minesInfo.next}x</b></span> : <span>{s.bet}: <b>{money(amount)}</b></span>}
          </div>
        </div>

        {!live && (
          <>
            <div className="zx-rowtxt"><span>{s.count}</span><b>{mineCount} · {s[rk]}</b></div>
            <div className="zx-chips" role="group" aria-label={s.count}>
              {MINE_CHIPS.map((m) => (
                <button key={m} type="button" className={"zx-chip" + (m === mineCount ? " on" : "")} onClick={() => chooseCount(m)}>{m}</button>
              ))}
            </div>
            <input className="zx-range" type="range" min={1} max={24} value={mineCount} onChange={(e) => chooseCount(Number(e.target.value))} aria-label={s.count} />
            <p className="zx-note">{s.hint}</p>
          </>
        )}

        {banner}

        <div className={"zx-board" + (lost ? " shake" : "")} role="grid" aria-label={s.mines}>
          {Array.from({ length: 25 }, (_, i) => {
            const isMine = mines.includes(i);
            const isOpen = opened.includes(i);
            const isHit = lost && hitTile === i;
            const ghost = ended && !isMine && !isOpen;
            const pend = busy && live && lastTap.current === i && !isOpen;
            let cls = "zx-tile";
            if (isHit) cls += " boom";
            else if (isMine) cls += " mine";
            else if (isOpen) cls += " gem";
            else if (ghost) cls += " gem ghost";
            else if (pend) cls += " pend";
            else if (!live) cls += " idle";
            return (
              <button key={i} type="button" className={cls} disabled={!live || busy || isOpen} aria-label={`${i + 1}`} onClick={() => pick(i)}>
                {isMine || isHit ? <Bomb /> : isOpen || ghost ? <Gem /> : null}
              </button>
            );
          })}
        </div>

        {!live ? (
          <button type="button" className="zx-cta start" disabled={disabled || busy || !(amount > 0)} onClick={start}>💣 {s.play}</button>
        ) : (
          <button type="button" className={"zx-cta" + (opened.length > 0 && !busy ? " live" : "")} disabled={busy || opened.length === 0} onClick={cash}>
            {opened.length === 0 ? s.pickFirst : `${s.cashout} · ${money(potential)}`}
          </button>
        )}
      </div>
    </div>
  );
}
