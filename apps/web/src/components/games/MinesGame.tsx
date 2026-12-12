"use client";
import { useEffect, useRef } from "react";
import { SfxToggle, useSfx } from "./sfx";
import "./batch1.css";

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
  onStart: () => Promise<void>;
  onCashout: () => Promise<void>;
  onPick: (tile: number) => Promise<void>;
}

const TEXT = {
  en: { mines: "Mines", next: "Next", play: "Start Mines", cashout: "Cash out", pickFirst: "Open a tile to begin", hint: "More mines = bigger multiplier and bigger risk." },
  am: { mines: "ፈንጂዎች", next: "ቀጣይ", play: "ፈንጂ ጀምር", cashout: "ገንዘብ ተቀበል", pickFirst: "ለመጀመር አንድ ሳጥን ይክፈቱ", hint: "ብዙ ፈንጂ = ትልቅ ብዜት፣ ትልቅ አደጋ።" },
};
const MINE_CHIPS = [1, 3, 5, 10, 24];

const Gem = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12l4 6-10 12L2 9l4-6z" fill="currentColor" fillOpacity=".25" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M2 9h20M9 3l-2 6 5 12 5-12-2-6" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>
);
const Bomb = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="14" r="7" fill="currentColor" /><path d="M15.5 8.5L19 5M18 3l3 3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" /><circle cx="8.5" cy="11.5" r="1.8" fill="#fff" fillOpacity=".45" /></svg>
);

export default function MinesGame({
  amount, mineCount, setMineCount, round, opened, mines, minesInfo,
  busy, disabled, lang, onStart, onCashout, onPick,
}: MinesProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();

  // Sounds. The tile the player last tapped tells a mine hit (tile not opened) from a cash-out or a cleared board.
  const lastTap = useRef<number | null>(null);
  const prevOpened = useRef(opened.length);
  const prevMines = useRef(mines.length);
  useEffect(() => {
    if (opened.length === prevOpened.current + 1) play("gem", opened.length);
    prevOpened.current = opened.length;
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mines.length > 0 && prevMines.current === 0) {
      const hitMine = lastTap.current !== null && !opened.includes(lastTap.current);
      play(hitMine ? "boom" : "win");
    }
    prevMines.current = mines.length;
  }, [mines]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => { lastTap.current = null; play("tap"); return onStart(); };
  const cash = () => { lastTap.current = null; return onCashout(); };
  const pick = (i: number) => { lastTap.current = i; return onPick(i); };

  const potential = minesInfo && minesInfo.multiplier > 0 ? Math.floor(amount * minesInfo.multiplier * 100 + 1e-9) / 100 : 0;
  const ended = !round && mines.length > 0;

  return (
    <div>
      <div className="b1-head">
        <span className="muted">
          {!round ? <>{s.mines}: <b>{mineCount}</b></> : minesInfo && (
            <>{minesInfo.multiplier > 0 ? <b>{minesInfo.multiplier}x · </b> : null}{s.next}: <b>{minesInfo.next}x</b></>
          )}
        </span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      {!round ? (
        <>
          <div className="b1-chips" role="group" aria-label={s.mines}>
            {MINE_CHIPS.map((m) => (
              <button key={m} type="button" className={"b1-chip" + (m === mineCount ? " on" : "")} onClick={() => setMineCount(m)}>{m}</button>
            ))}
          </div>
          <input type="range" min={1} max={24} value={mineCount} onChange={(e) => setMineCount(Number(e.target.value))} style={{ width: "100%", marginBottom: 4 }} aria-label={s.mines} />
          <p className="muted" style={{ fontSize: 12, margin: "0 0 8px" }}>{s.hint}</p>
          <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={start}>
            💣 {s.play}
          </button>
        </>
      ) : (
        <button className="btn green block" disabled={busy || opened.length === 0} onClick={cash}>
          {opened.length === 0 ? s.pickFirst : `${s.cashout} · ${potential.toFixed(2)}`}
        </button>
      )}

      <div className="b1-grid">
        {Array.from({ length: 25 }, (_, i) => {
          const isMine = mines.includes(i);
          const isOpen = opened.includes(i);
          const hit = isMine && ended && lastTap.current === i;
          return (
            <button
              key={i}
              type="button"
              disabled={!round || busy || isOpen}
              className={"b1-tile" + (isOpen ? " gem" : "") + (isMine ? " bomb" : "") + (hit ? " hit" : "")}
              aria-label={`${i + 1}`}
              onClick={() => pick(i)}
            >
              {isMine ? <Bomb /> : isOpen ? <Gem /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
