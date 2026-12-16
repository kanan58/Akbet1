"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import { Burst, Defs, Hand, Ring } from "./rpsArt";
import { LAND_MS, LOCK_MS, PICKS, SETTLE_DELAYS, fmtX, isPick, landAngle, pillOf, segmentFor, type Pick, type Result } from "./rpsLogic";
import * as sfx from "./rpsSfx";
import "./batch1.css";
import "./rps.css";

type Props = GameProps & {
  /** The hub's recent rounds (GET /games/history), used for the W / T / L strip. */
  history?: any[];
};

const TEXT = {
  en: {
    rock: "Rock", paper: "Paper", scissors: "Scissors", you: "You", house: "House", pick: "Pick a hand to play",
    win: "You win", tie: "Tie, stake returned", loss: "House wins", pays: "Win pays",
    winBig: "WIN", tieBig: "PUSH · TIE", lossBig: "LOSS", wait: "Rolling…", recent: "Recent", bet: "Stake",
    half: "½", dbl: "2x", max: "Max", stakeLbl: "Quick stake", title: "Rock Paper Scissors", sub: "Instant win",
    winW: "W", tieW: "T", lossW: "L", back: "stake back",
  },
  am: {
    rock: "ድንጋይ", paper: "ወረቀት", scissors: "መቀስ", you: "እርስዎ", house: "ቤቱ", pick: "ለመጫወት እጅ ይምረጡ",
    win: "አሸንፈዋል", tie: "እኩል፣ ውርርዱ ተመልሷል", loss: "ቤቱ አሸነፈ", pays: "ሲያሸንፉ",
    winBig: "አሸናፊ", tieBig: "እኩል", lossBig: "ሽንፈት", wait: "በመዞር ላይ…", recent: "የቅርብ ጊዜ", bet: "ውርርድ",
    half: "½", dbl: "2x", max: "ቢበዛ", stakeLbl: "ፈጣን ውርርድ", title: "ድንጋይ ወረቀት መቀስ", sub: "ፈጣን አሸናፊ",
    winW: "አ", tieW: "እ", lossW: "ተ", back: "ውርርዱ ተመልሷል",
  },
};
type Phase = "idle" | "wait" | "reveal" | "done";

export default function RpsGame({ amount, busy, disabled, lang, lastOut, runBet, balance, onSelectStake, history }: Props) {
  // Any language the app adds later falls back to English until it has its own strings.
  const s = (TEXT as Record<string, typeof TEXT.en>)[lang] ?? TEXT.en;
  const { muted, toggle } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [calmMode] = useState<boolean>(() => calm());

  const first = lastOut?.game === "rps" ? lastOut : null;
  const [winX, setWinX] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>(first ? "done" : "idle");
  const [chosen, setChosen] = useState<Pick | null>(first && isPick(first.pick) ? first.pick : null);
  const [shown, setShown] = useState<any>(first);
  const [cyc, setCyc] = useState<Pick>(first && isPick(first.house) ? first.house : "rock");
  const [burst, setBurst] = useState<{ k: number; kind: Result } | null>(null);

  const alive = useRef(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const waitTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopRoll = useRef<() => void>(() => {});
  const ringRef = useRef<SVGGElement>(null);
  const ang = useRef(0);
  const raf = useRef(0);
  const lastTs = useRef(0);
  const mode = useRef<"idle" | "spin" | "land">("idle");
  const land = useRef({ t0: 0, from: 0, to: 0 });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      timers.current.forEach(clearTimeout);
      if (waitTimer.current) clearInterval(waitTimer.current);
      stopRoll.current();
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, []);

  useEffect(() => {
    let live = true;
    api("/games/rps/odds").then((o: any) => { if (live && Number(o?.winMultiplier) > 0) setWinX(Number(o.winMultiplier)); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // ---- ring animation (driven from here so React does not re-render 60 times a second) ----
  const paintRing = () => ringRef.current?.setAttribute("transform", `rotate(${ang.current.toFixed(2)} 100 100)`);
  const loop = useCallback((ts: number) => {
    raf.current = 0;
    const dt = lastTs.current ? Math.min(0.05, (ts - lastTs.current) / 1000) : 0.016;
    lastTs.current = ts;
    if (mode.current === "spin") {
      ang.current += 600 * dt;
    } else if (mode.current === "land") {
      const L = land.current;
      const p = Math.min(1, (ts - L.t0) / LAND_MS);
      ang.current = L.from + (L.to - L.from) * (1 - Math.pow(1 - p, 3));
      if (p >= 1) { mode.current = "idle"; paintRing(); lastTs.current = 0; return; }
    } else { lastTs.current = 0; return; }
    paintRing();
    raf.current = requestAnimationFrame(loop);
  }, []);
  const kick = useCallback(() => { if (!raf.current) { lastTs.current = 0; raf.current = requestAnimationFrame(loop); } }, [loop]);

  // Attract mode: the LED hand flips slowly while nothing is going on.
  useEffect(() => {
    if (phase !== "idle" || calmMode) return;
    let i = 0;
    const id = setInterval(() => { i = (i + 1) % 3; setCyc(PICKS[i]!); }, 1500);
    return () => clearInterval(id);
  }, [phase, calmMode]);

  const clearAll = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (waitTimer.current) { clearInterval(waitTimer.current); waitTimer.current = null; }
  };
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(() => { if (alive.current) fn(); }, ms)); };

  const startWait = () => {
    clearAll();
    stopRoll.current();
    setPhase("wait");
    setShown(null);
    if (!calmMode) {
      mode.current = "spin";
      kick();
      let i = 0;
      waitTimer.current = setInterval(() => { i = (i + 1) % 3; setCyc(PICKS[i]!); }, 90);
    }
    stopRoll.current = mutedRef.current ? () => {} : sfx.roll();
  };

  const finish = (res: any) => {
    const result = (res.result as Result) ?? "loss";
    clearAll();
    stopRoll.current();
    stopRoll.current = () => {};
    mode.current = "idle";
    if (isPick(res.house)) setCyc(res.house);
    setShown(res);
    setPhase("done");
    setBurst({ k: Date.now(), kind: result });
    if (!mutedRef.current) { sfx.lock(); if (result === "win") sfx.win(); else if (result === "tie") sfx.tie(); else sfx.loss(); }
    buzz(result === "win" ? [20, 30, 20] : result === "loss" ? [60] : 15);
  };

  const reveal = (res: any) => {
    if (!alive.current) return;
    clearAll();
    stopRoll.current();
    stopRoll.current = () => {};
    if (calmMode) { finish(res); return; }
    setPhase("reveal");
    const seg = segmentFor((res.result as Result) ?? "loss", Math.random());
    const from = ((ang.current % 360) + 360) % 360;
    ang.current = from;
    land.current = { t0: performance.now(), from, to: landAngle(from, seg, 2) };
    mode.current = "land";
    kick();
    if (!mutedRef.current) sfx.settle(SETTLE_DELAYS);
    let t = 0, idx = Math.floor(Math.random() * 3);
    for (const d of SETTLE_DELAYS) { t += d; later(() => { idx = (idx + 1) % 3; setCyc(PICKS[idx]!); }, t); }
    later(() => finish(res), LOCK_MS);
  };

  const play = (p: Pick) => {
    if (disabled || busy || phase === "wait" || phase === "reveal" || !(amount > 0)) return;
    sfx.unlockAudio();
    setChosen(p);
    startWait();
    void runBet("/games/rps", { amount, pick: p }).then((res) => {
      if (!alive.current) return;
      if (res && res.game === "rps") reveal(res);
      else { clearAll(); stopRoll.current(); stopRoll.current = () => {}; mode.current = "idle"; setPhase("idle"); }
    });
  };

  // ---- quick stakes (the hub owns the stake) ----
  const bal = balance === null || balance === undefined ? NaN : Number(balance);
  const stakeOff = disabled || busy || !onSelectStake || phase === "wait" || phase === "reveal";
  const half = () => { if (!mutedRef.current) sfx.chip(); onSelectStake?.(Math.max(0.01, floor2(amount / 2))); };
  const dbl = () => { if (!mutedRef.current) sfx.chip(); const v = floor2(amount * 2); onSelectStake?.(Number.isFinite(bal) ? Math.min(v, floor2(bal)) : v); };
  const max = () => { if (Number.isFinite(bal) && bal > 0) { if (!mutedRef.current) sfx.chip(); onSelectStake?.(floor2(bal)); } };

  const pills = useMemo(
    () => (history ?? []).filter((r: any) => r?.game === "rps").slice(0, 8).map((r: any) => ({ id: String(r.roundId), ...pillOf(r) })),
    [history],
  );

  const done = phase === "done" && shown;
  const result: Result | null = done ? ((shown.result as Result) ?? "loss") : null;
  const you: Pick | null = done && isPick(shown.pick) ? shown.pick : chosen;
  const house: Pick | null = done && isPick(shown.house) ? shown.house : null;
  const rolling = phase === "wait" || phase === "reveal";
  const winPayout = winX ? floor2(amount * winX) : null;
  const w = (r: Result) => (result === null ? "" : result === "tie" ? "tie" : result === "win" ? (r === "win" ? "win" : "lose") : r === "win" ? "lose" : "win");

  const banner = (() => {
    if (rolling) return <div className="rpx-banner idle" role="status">{s.wait}</div>;
    if (!done || !result) return <div className="rpx-banner idle" role="status">{s.pick}</div>;
    const big = result === "win" ? s.winBig : result === "tie" ? s.tieBig : s.lossBig;
    const mult = Number(shown.multiplier) || 0;
    const pay = Number(shown.payout) || 0;
    return (
      <div className={"rpx-banner " + result} role="status">
        <span className="big">{big}</span>
        <span className="x">x{fmtX(mult)}</span>
        <span className="amt">{result === "loss" ? "0.00" : result === "tie" ? `${money(pay)} (${s.back})` : money(pay)}</span>
      </div>
    );
  })();

  const cardOff = disabled || busy || rolling || !(amount > 0);

  return (
    <div className={"rpx" + (calmMode ? " calm" : "")}>
      <Defs />
      <div className="rpx-head">
        <div className="rpx-recent" role="list" aria-label={s.recent}>
          {pills.length === 0
            ? <span className="rpx-hint">{s.recent}</span>
            : pills.map((p) => (
              <span key={p.id} role="listitem" className={`rpx-pill ${p.kind}`}>
                <b>{p.kind === "w" ? s.winW : p.kind === "t" ? s.tieW : s.lossW}</b><small>{fmtX(p.m)}x</small>
              </span>
            ))}
        </div>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang === "am" ? "am" : "en"} />
      </div>

      <div className="rpx-stage">
        <div className="rpx-title">{s.title}<small>{s.sub}</small></div>
        <div className="rpx-ring">
          <Ring
            ringRef={ringRef}
            hand={done && house ? house : cyc}
            winText={winX ? `x${fmtX(winX)}` : "WIN"}
            tieText="x1"
            lossText="x0"
            locked={result}
          />
          {burst && phase === "done" && <Burst key={burst.k} kind={burst.kind} few={calmMode} />}
        </div>

        <div className="rpx-duel">
          <div className={"rpx-side " + w("win") + (rolling ? " pulse" : "")}>
            <div className="rpx-hbox">{you ? <Hand pick={you} /> : <span className="rpx-q">?</span>}</div>
            <small>{s.you}</small>
          </div>
          <span className="rpx-vs">VS</span>
          <div className={"rpx-side " + w("loss") + (rolling ? " pulse" : "")}>
            <div className="rpx-hbox">{house ? <Hand pick={house} /> : <span className="rpx-q">?</span>}</div>
            <small>{s.house}</small>
          </div>
        </div>
        {banner}
      </div>

      <div className="rpx-cards" role="group" aria-label={s.pick}>
        {PICKS.map((p) => (
          <button key={p} type="button" className={`rpx-card ${p}` + (chosen === p ? " sel" : "")} aria-pressed={chosen === p} disabled={cardOff} onClick={() => play(p)}>
            <Hand pick={p} />
            <span>{s[p]}</span>
          </button>
        ))}
      </div>

      <div className="rpx-stake" role="group" aria-label={s.stakeLbl}>
        <span>{s.bet}: {money(amount)}</span>
        <button type="button" className="rpx-bet" disabled={stakeOff} onClick={half}>{s.half}</button>
        <button type="button" className="rpx-bet" disabled={stakeOff} onClick={dbl}>{s.dbl}</button>
        <button type="button" className="rpx-bet" disabled={stakeOff || !Number.isFinite(bal) || !(bal > 0)} onClick={max}>{s.max}</button>
      </div>
      {winX && (
        <p className="rpx-pays">
          {s.pays} <b>{winX.toFixed(2)}x</b>{winPayout ? <> → <b>{money(winPayout)}</b></> : null} · {s.tieBig} <b>1.00x</b> · {s.lossBig} <b>0x</b>
        </p>
      )}
    </div>
  );
}
