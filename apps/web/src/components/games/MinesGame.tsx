"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { api } from "../../lib/firebase";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import { BombArt, Burst, Defs, GemArt, Icon, fmtBig } from "./minesArt";
import * as sfx from "./minesSfx";
import "./mines.css";
import "./minesPlus.css";
import { AUTO_CHIPS, isAutoTarget, ladderWindow, outlook, shouldAutoCash, winTier } from "./minesLogic";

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
  /** Wallet balance and the hub's stake setter, for the in-game ½ / 2x / Max chips. */
  balance?: string | number | null;
  onSelectStake?: (v: number) => void;
  /** The hub's recent rounds (GET /games/history), used for the recent multiplier pills. */
  history?: any[];
}

const TEXT = {
  en: {
    mines: "Mines", mult: "Multiplier", cash: "Cash-out value", next: "Next", bet: "Bet", safe: "Safe found",
    play: "PLAY", cashout: "CASH OUT", pickFirst: "Open a tile to unlock cash out",
    hint: "More mines = bigger multiplier and bigger risk.", count: "Mines on the board",
    low: "Low risk", med: "Medium risk", high: "High risk", ext: "Extreme risk",
    boom: "Boom! You hit a mine", cashed: "Cashed out", cleared: "Board cleared", lost: "Lost", won: "Won",
    gems: "Gems left", bombs: "Bombs", payout: "Payout", random: "Random Pick", recent: "Recent",
    half: "½", dbl: "2x", max: "Max", stake: "Quick stake", firstPick: "1st pick", clearAll: "Clear all", gemW: "gem", bombW: "bomb",
    ladder: "Multipliers", nextWin: "Next win", profit: "Profit", auto: "Auto cash out", off: "Off",
    nice: "NICE WIN", big: "BIG WIN", mega: "MEGA WIN", keys: "Shortcuts: R random pick, C cash out",
  },
  am: {
    mines: "ፈንጂዎች", mult: "ብዜት", cash: "የሚቀበሉት", next: "ቀጣይ", bet: "ውርርድ", safe: "ያገኙት ደህና",
    play: "ፈንጂ ጀምር", cashout: "ገንዘብ ተቀበል", pickFirst: "ለመቀበል አንድ ሳጥን ይክፈቱ",
    hint: "ብዙ ፈንጂ = ትልቅ ብዜት፣ ትልቅ አደጋ።", count: "በሰሌዳው ላይ ያሉ ፈንጂዎች",
    low: "ዝቅተኛ አደጋ", med: "መካከለኛ አደጋ", high: "ከፍተኛ አደጋ", ext: "እጅግ ከፍተኛ አደጋ",
    boom: "ቡም! ፈንጂ መቱ", cashed: "ተቀብለዋል", cleared: "ሰሌዳው ተጠርጓል", lost: "ተሸንፈዋል", won: "አሸንፈዋል",
    gems: "የቀሩ ዕንቁዎች", bombs: "ፈንጂዎች", payout: "ክፍያ", random: "በዘፈቀደ ምረጥ", recent: "የቅርብ ጊዜ",
    half: "½", dbl: "2x", max: "ቢበዛ", stake: "ፈጣን ውርርድ", firstPick: "1ኛ ምርጫ", clearAll: "ሁሉንም ሲያጸዱ", gemW: "ዕንቁ", bombW: "ፈንጂ",
    ladder: "ብዜቶች", nextWin: "ቀጣይ ድል", profit: "ትርፍ", auto: "ራስ-ሰር ገንዘብ ተቀበል", off: "አጥፋ",
    nice: "ጥሩ ድል!", big: "ትልቅ ድል!", mega: "እጅግ ትልቅ ድል!", keys: "አቋራጭ፦ R በዘፈቀደ ምረጥ፣ C ገንዘብ ተቀበል",
  },
};
const MINE_CHIPS = [1, 3, 5, 10, 15, 20, 24];
const AUTO_KEY = "akbet.mines.auto";
const CONFETTI = ["#2ee59d", "#f5b718", "#5ec8ff", "#ff4d5e"];
const risk = (m: number) => (m <= 3 ? "low" : m <= 8 ? "med" : m <= 15 ? "high" : "ext") as "low" | "med" | "high" | "ext";
const level = (m: number) => (m <= 0 ? 0 : m < 2 ? 1 : m < 10 ? 2 : 3);

/** Payout curve (log scale) of the multiplier after 1, 2, ... safe picks, from GET /games/mines/odds. */
function Curve({ steps, first, clear }: { steps: number[]; first: string; clear: string }) {
  const n = steps.length;
  const lo = Math.log(steps[0]!), hi = Math.log(steps[n - 1]!);
  const span = Math.max(1e-6, hi - lo);
  const pts = steps.map((v, i) => `${(i / Math.max(1, n - 1)) * 100},${(33 - ((Math.log(v) - lo) / span) * 28).toFixed(2)}`);
  return (
    <div className="mx-curve">
      {n > 1 && (
        <svg viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="mxCurveG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f5b718" stopOpacity=".45" /><stop offset="1" stopColor="#f5b718" stopOpacity="0" /></linearGradient></defs>
          <polygon points={`0,36 ${pts.join(" ")} 100,36`} fill="url(#mxCurveG)" />
          <polyline points={pts.join(" ")} fill="none" stroke="#ffd45e" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      )}
      <p><span>{first} <b>x{fmtBig(steps[0]!)}</b></span><span>{clear} <b>x{fmtBig(steps[n - 1]!)}</b></span></p>
    </div>
  );
}

export default function MinesGame({
  amount, mineCount, setMineCount, round, opened, mines, minesInfo,
  busy, disabled, lang, lastOut, onStart, onCashout, onPick, balance, onSelectStake, history,
}: MinesProps) {
  const s = TEXT[lang];
  const { muted, toggle } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [calmMode] = useState<boolean>(() => calm());

  const lastTap = useRef<number | null>(null);
  const prevOpened = useRef(opened.length);
  const prevMines = useRef(mines.length);
  const [burst, setBurst] = useState<{ tile: number; kind: "gem" | "bomb"; k: number } | null>(null);
  const [pop, setPop] = useState<{ tile: number; text: string; k: number } | null>(null);
  const [curves, setCurves] = useState<Record<number, number[]>>({});

  // A gem was uncovered: crystal chime that climbs with every consecutive gem, sparkles, floating multiplier.
  useEffect(() => {
    if (opened.length === prevOpened.current + 1) {
      const tile = opened[opened.length - 1]!;
      if (!mutedRef.current) sfx.chime(opened.length);
      buzz(12);
      if (!calmMode) {
        const m = minesInfo && minesInfo.multiplier > 0 ? minesInfo.multiplier : lastOut?.game === "mines" && lastOut.multiplier > 0 ? Number(lastOut.multiplier) : 0;
        const k = Date.now();
        setBurst({ tile, kind: "gem", k });
        if (m > 0) setPop({ tile, text: `+${m}x`, k });
      }
    }
    prevOpened.current = opened.length;
  }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps

  // The round ended and the server revealed the board: a mine was hit (the tile tapped last is not an opened gem) or the player cashed out.
  useEffect(() => {
    if (mines.length > 0 && prevMines.current === 0) {
      const t = lastTap.current;
      const hitMine = t !== null && !opened.includes(t);
      if (hitMine) {
        if (!mutedRef.current) sfx.boom();
        buzz([40, 40, 90]);
        if (!calmMode) setBurst({ tile: t, kind: "bomb", k: Date.now() });
      } else {
        if (!mutedRef.current) sfx.cash();
        buzz([20, 30, 20]);
      }
    }
    prevMines.current = mines.length;
  }, [mines]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!burst) return; const t = setTimeout(() => setBurst(null), 1400); return () => clearTimeout(t); }, [burst]);
  useEffect(() => { if (!pop) return; const t = setTimeout(() => setPop(null), 1400); return () => clearTimeout(t); }, [pop]);

  const start = () => { lastTap.current = null; if (!mutedRef.current) sfx.start(); else sfx.unlockAudio(); return onStart(); };
  const cash = () => { lastTap.current = null; return onCashout(); };
  const pick = (i: number) => { lastTap.current = i; sfx.unlockAudio(); return onPick(i); };
  const chooseCount = (n: number) => {
    const v = Math.max(1, Math.min(24, n));
    if (v !== mineCount && !mutedRef.current) sfx.tick();
    setMineCount(v);
  };
  // Auto-pick: one tap opens a random tile that is still closed. The server alone decides whether it is a mine.
  const randomPick = () => {
    if (busy) return;
    const free: number[] = [];
    for (let i = 0; i < 25; i++) if (!opened.includes(i)) free.push(i);
    if (free.length) void pick(free[Math.floor(Math.random() * free.length)]!);
  };

  const live = !!round;
  const ended = !round && mines.length > 0;
  const mult = minesInfo && minesInfo.multiplier > 0 ? minesInfo.multiplier : 0;
  const potential = mult > 0 ? floor2(amount * mult) : 0;
  const safeTotal = 25 - mineCount;
  const gemsLeft = Math.max(0, safeTotal - opened.length);
  const out = lastOut?.game === "mines" ? lastOut : null;
  const hitTile: number | null =
    ended && out?.status === "lost" && typeof out.hit === "number" ? out.hit
    : ended && lastTap.current !== null && !opened.includes(lastTap.current) ? lastTap.current : null;
  const lost = ended && hitTile !== null;
  const rk = risk(mineCount);

  // Payout curve preview for the chosen mine count (read-only, cached per count).
  useEffect(() => {
    if (curves[mineCount]) return;
    let dead = false;
    const t = setTimeout(() => {
      api(`/games/mines/odds?mines=${mineCount}`).then((r: any) => {
        if (dead || !Array.isArray(r?.steps) || r.steps.length === 0) return;
        setCurves((c) => ({ ...c, [mineCount]: r.steps.map(Number) }));
      }).catch(() => { /* older API without the preview: the picker works without it */ });
    }, 250);
    return () => { dead = true; clearTimeout(t); };
  }, [mineCount, curves]);
  const curve = curves[mineCount] ?? null;
  const nextMult: number | null = live ? (minesInfo && gemsLeft > 0 ? minesInfo.next : null) : !ended && curve ? curve[0]! : null;

  // Quick stakes (the hub owns the stake).
  const bal = balance === null || balance === undefined ? NaN : Number(balance);
  const stakeOff = disabled || busy || !onSelectStake;
  const half = () => onSelectStake?.(Math.max(0.01, floor2(amount / 2)));
  const dbl = () => { const v = floor2(amount * 2); onSelectStake?.(Number.isFinite(bal) ? Math.min(v, floor2(bal)) : v); };
  const max = () => { if (Number.isFinite(bal) && bal > 0) onSelectStake?.(floor2(bal)); };

  const pills = useMemo(
    () => (history ?? []).filter((r: any) => r?.game === "mines").slice(0, 8).map((r: any) => ({ id: String(r.roundId), m: Number(r.multiplier) || 0 })),
    [history],
  );

  // ---- modern extras: auto cash-out, multiplier ladder, next-win line, shortcuts, big-win celebration ----
  // None of these decides anything: tile results and payouts still come from the server.
  const [auto, setAuto] = useState<number>(0);
  useEffect(() => {
    try { const v = Number(localStorage.getItem(AUTO_KEY)); if (isAutoTarget(v)) setAuto(v); } catch { /* storage blocked: stays off */ }
  }, []);
  const chooseAuto = (v: number) => {
    setAuto(v);
    try { localStorage.setItem(AUTO_KEY, String(v)); } catch { /* ignore */ }
    if (!mutedRef.current) sfx.tick();
  };
  const autoFired = useRef("");
  useEffect(() => {
    if (shouldAutoCash({ live, auto, mult, found: opened.length, busy, alreadyFired: autoFired.current === round })) {
      autoFired.current = round;      // once per round
      void cash();
    }
  }, [live, auto, mult, opened.length, busy, round]); // eslint-disable-line react-hooks/exhaustive-deps

  const ladder = useMemo(() => (curve && (live || ended) ? ladderWindow(curve, opened.length) : []), [curve, live, ended, opened.length]);
  const ladderRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ladderRef.current?.querySelector<HTMLElement>(".now, .next");
    el?.scrollIntoView?.({ block: "nearest", inline: "center", behavior: calmMode ? "auto" : "smooth" });
  }, [opened.length, ladder.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = outlook(amount, mult, nextMult);

  // desktop shortcuts: R = random pick, C = cash out
  const keyAct = useRef({ live: false, busy: false, found: 0, randomPick, cash });
  keyAct.current = { live, busy, found: opened.length, randomPick, cash };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      const a = keyAct.current;
      if (!a.live || a.busy) return;
      const k = e.key.toLowerCase();
      if (k === "r") { e.preventDefault(); a.randomPick(); }
      else if (k === "c" && a.found > 0) { e.preventDefault(); void a.cash(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // celebration after a cash-out of 2x or more (once per round)
  const [cele, setCele] = useState<{ k: string; tier: 1 | 2 | 3; amt: number; m: number } | null>(null);
  const celeKey = useRef("");
  useEffect(() => {
    if (!ended || lost || !out || out.status !== "won") return;
    const m = Number(out.multiplier) || 0;
    const key = String(out.roundId ?? `${out.payout}-${m}`);
    if (celeKey.current === key) return;
    celeKey.current = key;
    const tier = winTier(m);
    if (tier === 0) return;
    setCele({ k: key, tier, amt: Number(out.payout ?? 0), m });
    const t = setTimeout(() => setCele(null), 2800);
    return () => clearTimeout(t);
  }, [ended, lost, out]); // eslint-disable-line react-hooks/exhaustive-deps

  let banner: ReactNode = null;
  if (ended && out && out.status && out.status !== "open") {
    const won = out.status === "won";
    const cleared = out.safe === true;
    banner = (
      <div className={"mx-banner " + (lost ? "lose" : won ? "win" : "push")} role="status">
        <span>
          {lost ? s.boom : cleared ? s.cleared : won ? s.cashed : s.lost}
          {typeof out.multiplier === "number" && out.multiplier > 0 && !lost && <small>{out.multiplier}x</small>}
        </span>
        <span className="amt">{lost ? "0.00" : money(Number(out.payout ?? 0))}</span>
      </div>
    );
  }

  return (
    <div className={"mx" + (calmMode ? " calm" : "")}>
      <Defs />
      <div className="mx-head">
        <span className="mx-tag"><i className={"mx-dot " + (rk === "low" ? "" : rk)} />{s.mines} <b>{mineCount}</b></span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="mx-panel">
        <div className="mx-recent" role="list" aria-label={s.recent}>
          {pills.length === 0
            ? <span className="mx-hint">{s.recent}</span>
            : pills.map((p) => <span key={p.id} role="listitem" className={`mx-pill l${level(p.m)}`}>x{Number(p.m.toFixed(2))}</span>)}
        </div>

        <div className="mx-hud" aria-live="polite">
          <div className="mx-counts">
            <span className="mx-cnt gem"><Icon id="gem" /><small>{s.gems}</small><b>{gemsLeft}</b></span>
            <span className="mx-cnt bomb"><Icon id="bomb" /><small>{s.bombs}</small><b>{mineCount}</b></span>
          </div>
          <div className="mx-stats">
            <div className="mx-stat"><span className="mx-k">{s.mult}</span><b key={mult} className={"mx-v " + (mult > 0 ? "em pop" : "dim")}>{mult > 0 ? `${mult}x` : "1.00x"}</b></div>
            <div className="mx-stat"><span className="mx-k">{s.next}</span><b className={"mx-v " + (nextMult ? "gold" : "dim")}>{nextMult ? `${nextMult}x` : "—"}</b></div>
            <div className="mx-stat"><span className="mx-k">{s.payout}</span><b key={potential} className={"mx-v " + (potential > 0 ? "em pop" : "dim")}>{potential > 0 ? money(potential) : "0.00"}</b></div>
          </div>
          <div className="mx-meter" aria-hidden="true"><i style={{ width: `${(opened.length / safeTotal) * 100}%` }} /></div>
          {ladder.length > 0 && (
            <div className="mx-ladder" ref={ladderRef} role="list" aria-label={s.ladder}>
              {ladder.map((p) => (
                <span key={p.i} role="listitem" className={"mx-step-pill " + p.state}>{p.state === "done" ? "✓ " : ""}x{Number(p.m.toFixed(2))}</span>
              ))}
            </div>
          )}
          {live && (look.nextPayout !== null || look.profit > 0) && (
            <p className="mx-outlook">
              {look.nextPayout !== null && <span>{s.nextWin} <b>{money(look.nextPayout)}</b></span>}
              {look.profit > 0 && <span>{s.profit} <b className="up">+{money(look.profit)}</b></span>}
            </p>
          )}
        </div>

        {banner}

        <div className={"mx-board" + (lost ? " shake flash" : "")} role="grid" aria-label={s.mines}>
          {Array.from({ length: 25 }, (_, i) => {
            const isMine = mines.includes(i);
            const isOpen = opened.includes(i);
            const isHit = lost && hitTile === i;
            const ghost = ended && !isMine && !isOpen;
            const pend = busy && live && lastTap.current === i && !isOpen;
            const bomb = isMine || isHit;
            const flip = isOpen || bomb || ghost;
            const d = ended && !isOpen && !isHit ? (lost ? 300 : 80) + i * 22 : 0;
            let cls = "mx-tile " + (bomb ? "bomb" : "gem");
            if (flip) cls += " flip";
            if (isHit) cls += " hit";
            if (ghost) cls += " ghost";
            if (pend) cls += " pend";
            return (
              <button
                key={i}
                type="button"
                className={cls}
                style={{ "--d": `${d}ms` } as CSSProperties}
                disabled={!live || busy || isOpen}
                aria-label={`${i + 1}${bomb ? " " + s.bombW : isOpen || ghost ? " " + s.gemW : ""}`}
                onClick={() => pick(i)}
              >
                <span className="mx-card">
                  <span className="mx-face mx-front"><i className="mx-q">?</i></span>
                  <span className={"mx-face mx-back " + (bomb ? "bomb" : "gem")}>
                    {bomb ? <BombArt skull={isHit} /> : isOpen || ghost ? <GemArt /> : null}
                  </span>
                </span>
                {burst && burst.tile === i && <Burst key={burst.k} kind={burst.kind} />}
                {pop && pop.tile === i && <span key={pop.k} className="mx-pop">{pop.text}</span>}
              </button>
            );
          })}
          {cele && (
            <div key={cele.k} className={"mx-cele t" + cele.tier} role="status">
              {!calmMode && Array.from({ length: 18 }, (_, i) => (
                <i key={i} style={{ "--x": `${(i * 53) % 100}%`, "--r": `${(i * 47) % 360}deg`, "--t": `${(i % 6) * 0.12}s`, "--c": CONFETTI[i % 4] } as CSSProperties} />
              ))}
              <b>{[s.nice, s.big, s.mega][cele.tier - 1]}</b>
              <span>x{Number(cele.m.toFixed(2))}</span>
              <strong>{money(cele.amt)}</strong>
            </div>
          )}
        </div>

        {!live && (
          <>
            <div className="mx-sel">
              <div className="mx-rowtxt"><span>{s.count}</span><span className="mx-active">{mineCount} · {s[rk]}</span></div>
              <div className="mx-chips" role="group" aria-label={s.count}>
                {MINE_CHIPS.map((m) => (
                  <button key={m} type="button" className={"mx-chip" + (m === mineCount ? " on" : "")} aria-pressed={m === mineCount} onClick={() => chooseCount(m)}>{m}</button>
                ))}
              </div>
              <div className="mx-step">
                <button type="button" aria-label="−" disabled={mineCount <= 1} onClick={() => chooseCount(mineCount - 1)}>−</button>
                <input className="mx-range" type="range" min={1} max={24} value={mineCount} onChange={(e) => chooseCount(Number(e.target.value))} aria-label={s.count} />
                <button type="button" aria-label="+" disabled={mineCount >= 24} onClick={() => chooseCount(mineCount + 1)}>+</button>
              </div>
              {curve && <Curve steps={curve} first={s.firstPick} clear={s.clearAll} />}
              <p className="mx-note">{s.hint}</p>
            </div>
            <div className="mx-quick" role="group" aria-label={s.stake}>
              <span>{s.bet}: {money(amount)}</span>
              <button type="button" className="mx-bet" disabled={stakeOff} onClick={half}>{s.half}</button>
              <button type="button" className="mx-bet" disabled={stakeOff} onClick={dbl}>{s.dbl}</button>
              <button type="button" className="mx-bet" disabled={stakeOff || !Number.isFinite(bal) || !(bal > 0)} onClick={max}>{s.max}</button>
            </div>
          </>
        )}

        <div className="mx-autoRow" role="group" aria-label={s.auto}>
          <span>{s.auto}</span>
          {AUTO_CHIPS.map((v) => (
            <button key={v} type="button" className={"mx-mini" + (v === auto ? " on" : "")} aria-pressed={v === auto} onClick={() => chooseAuto(v)}>{v === 0 ? s.off : `${v}x`}</button>
          ))}
        </div>

        {!live ? (
          <div className="mx-actions">
            <button type="button" className="mx-cta" disabled={disabled || busy || !(amount > 0)} onClick={start}><span>💣 {s.play}</span></button>
          </div>
        ) : (
          <div className="mx-actions live">
            <button
              type="button"
              className={"mx-cta cash" + (opened.length > 0 && !busy ? " pulse" : opened.length === 0 ? " wait" : "")}
              disabled={busy || opened.length === 0}
              aria-keyshortcuts="C"
              onClick={cash}
            >
              <span>{opened.length === 0 ? s.pickFirst : `${s.cashout} · ${money(potential)}`}</span>
            </button>
            <button type="button" className="mx-rand" disabled={busy} aria-keyshortcuts="R" onClick={randomPick}><span>🎲 {s.random}</span></button>
          </div>
        )}
        {live && <p className="mx-keys">{s.keys}</p>}
      </div>
    </div>
  );
}
