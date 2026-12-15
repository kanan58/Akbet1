"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import { api } from "../../lib/firebase";
import { SfxToggle } from "./sfx";
import {
  DEFAULT_RISK, DEFAULT_ROWS, RISKS, ROW_CHOICES, W, fmtMult, makeBallSprite, makeGeo, makePegSprite, makePocketSprites, makeStaticLayer, tierOf,
  type Risk,
} from "./plinkoBoard";
import { addBall, isActive, makeFx, render, update, type Fx, type Layers } from "./plinkoFx";
import * as sfx from "./plinkoSfx";
import "./plinko.css";

const TEXT = {
  en: {
    play: "PLAY", stop: "STOP", risk: "Risk", low: "Low", med: "Medium", high: "High", rows: "Rows", auto: "Auto-Drop",
    recent: "Recent", half: "½", dbl: "2x", max: "Max", board: "Plinko board", stake: "Quick stake",
  },
  am: {
    play: "ኳሱን ልቀቅ", stop: "አቁም", risk: "አደጋ", low: "ዝቅተኛ", med: "መካከለኛ", high: "ከፍተኛ", rows: "ረድፎች", auto: "ራስ-ሰር",
    recent: "የቅርብ ጊዜ", half: "½", dbl: "2x", max: "ቢበዛ", board: "የፕሊንኮ ሰሌዳ", stake: "ፈጣን ውርርድ",
  },
};

// Used only when the server has no rows / risk support yet (older API): the original 10-row board.
const LEGACY_ROWS = 10;
const LEGACY_SLOTS = [8.5, 2.5, 1.3, 0.85, 0.5, 0.34, 0.5, 0.85, 1.3, 2.5, 8.5];

const MUTE_KEY = "akbet.plinko.mute";
const MAX_FLYING = 5;      // balls on the board at once while Auto-Drop is on
const floor2 = (n: number) => Math.floor(n * 100 + 1e-9) / 100;

interface Pill { id: number; m: number; t: number }

export default function PlinkoGame({ amount, busy, disabled, lang, lastOut, runBet, balance, onSelectStake }: GameProps) {
  const s = TEXT[lang];
  const [rows, setRows] = useState<number>(DEFAULT_ROWS);
  const [risk, setRisk] = useState<Risk>(DEFAULT_RISK);
  const [legacy, setLegacy] = useState(false);
  const [slots, setSlots] = useState<number[] | null>(null);
  const [recent, setRecent] = useState<Pill[]>([]);
  const [auto, setAuto] = useState(false);
  const [muted, setMuted] = useState(false);
  const [flying, setFlying] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<Fx | null>(null);
  const layersRef = useRef<Layers | null>(null);
  const scaleRef = useRef({ sc: 1, css: 1 });
  const slotsRef = useRef<number[] | null>(null);
  const rafRef = useRef(0);
  const lastTs = useRef(0);
  const mutedRef = useRef(false);
  const legacyRef = useRef(false);
  const seen = useRef<string | null>(lastOut?.game === "plinko" && lastOut.roundId ? String(lastOut.roundId) : null);
  const pending = useRef<{ path: number[]; slot: number; mult: number } | null>(null);
  const odds = useRef(new Map<string, number[]>());
  const pillId = useRef(1);

  // ---- drawing ----
  const renderOnce = useCallback(() => {
    const fx = fxRef.current, L = layersRef.current, ctx = canvasRef.current?.getContext("2d");
    if (fx && L && ctx) render(ctx, fx, L, scaleRef.current.sc, scaleRef.current.css, slotsRef.current);
  }, []);

  const frame = useCallback((ts: number) => {
    rafRef.current = 0;
    const fx = fxRef.current, L = layersRef.current, ctx = canvasRef.current?.getContext("2d");
    if (!fx || !L || !ctx) return;
    const dt = lastTs.current ? (ts - lastTs.current) / 1000 : 0.016;
    lastTs.current = ts;
    const events = update(fx, dt);
    for (const e of events) {
      if (e.type === "hit") { if (!mutedRef.current) sfx.plink(e.row, e.rows); continue; }
      const level = e.mult >= 50 ? 3 : e.mult >= 10 ? 2 : e.mult >= 1 ? 1 : 0;
      if (!mutedRef.current) sfx.land(level);
      const pill: Pill = { id: pillId.current++, m: e.mult, t: tierOf(e.slot, fx.g.rows) };
      setRecent((r) => [pill, ...r].slice(0, 8));
    }
    if (events.length) setFlying(fx.balls.length);
    render(ctx, fx, L, scaleRef.current.sc, scaleRef.current.css, slotsRef.current);
    if (isActive(fx)) rafRef.current = requestAnimationFrame(frame);
    else lastTs.current = 0;
  }, []);

  const kick = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(frame);
  }, [frame]);

  // Canvas size + pre-rendered layers (pegs, board, nozzle, pockets). Logical coordinates do not depend on the size, so balls keep flying through a resize.
  const layout = useCallback(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current, fx = fxRef.current;
    if (!canvas || !wrap || !fx) return;
    const g = fx.g;
    const cssW = Math.max(240, Math.min(wrap.clientWidth || 300, 420));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round((g.h * canvas.width) / W);
    const sc = canvas.width / W;
    scaleRef.current = { sc, css: cssW / W };
    const peg = makePegSprite(g, sc);
    layersRef.current = { peg, ball: makeBallSprite(g, sc), pockets: makePocketSprites(g, sc), stat: makeStaticLayer(g, sc, peg) };
    renderOnce();
    if (fx.balls.length) kick();
  }, [renderOnce, kick]);

  const startBall = useCallback((b: { path: number[]; slot: number; mult: number }): boolean => {
    const fx = fxRef.current;
    if (!fx || !addBall(fx, b.path, b.slot, b.mult)) return false;
    setFlying(fx.balls.length);
    kick();
    return true;
  }, [kick]);

  // New board for this row count.
  useEffect(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    lastTs.current = 0;
    const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    fxRef.current = makeFx(makeGeo(rows), reduced);
    setFlying(0);
    layout();
    const p = pending.current;
    if (p && p.path.length === rows) { pending.current = null; startBall(p); }
  }, [rows, layout, startBall]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return;
    let last = wrap.clientWidth;
    const ro = new ResizeObserver(() => { if (Math.abs(wrap.clientWidth - last) > 1) { last = wrap.clientWidth; layout(); } });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [layout]);

  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  // ---- sound ----
  useEffect(() => {
    try {
      const m = localStorage.getItem(MUTE_KEY) === "1";
      mutedRef.current = m; setMuted(m);
    } catch { /* storage blocked */ }
    const unlock = () => { sfx.unlockAudio(); };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);
  const toggleMute = useCallback(() => {
    const m = !mutedRef.current;
    mutedRef.current = m; setMuted(m);
    try { localStorage.setItem(MUTE_KEY, m ? "1" : "0"); } catch { /* storage blocked */ }
    if (!m) sfx.drop();
  }, []);

  // ---- payout table preview for the chosen board (the server's numbers, scaled to the live RTP) ----
  useEffect(() => {
    if (legacy) return;
    const key = `${rows}_${risk}`;
    const hit = odds.current.get(key);
    if (hit) { slotsRef.current = hit; setSlots(hit); renderOnce(); return; }
    if (slotsRef.current && slotsRef.current.length !== rows + 1) { slotsRef.current = null; setSlots(null); renderOnce(); }
    let dead = false;
    api(`/games/plinko/odds?rows=${rows}&risk=${risk}`).then((r: any) => {
      if (dead || !Array.isArray(r?.slots) || r.slots.length !== rows + 1) return;
      const arr = r.slots.map(Number);
      odds.current.set(key, arr);
      slotsRef.current = arr; setSlots(arr); renderOnce();
    }).catch((e: any) => { if (!dead && e?.status === 404) setLegacy(true); });
    return () => { dead = true; };
  }, [rows, risk, legacy, renderOnce]);

  // An API without rows / risk support: play the original board.
  useEffect(() => {
    legacyRef.current = legacy;
    if (!legacy) return;
    setAuto(false);
    slotsRef.current = LEGACY_SLOTS; setSlots(LEGACY_SLOTS);
    setRows(LEGACY_ROWS);
  }, [legacy]);

  // ---- a finished round arrives from the server: the ball follows exactly the path it chose ----
  useEffect(() => {
    const o = lastOut;
    if (!o || o.game !== "plinko") return;
    const id = o.roundId ? String(o.roundId) : "";
    if (id && id === seen.current) return;
    seen.current = id || null;
    const path = Array.isArray(o.path) ? o.path.map(Number) : [];
    if (!path.length) return;
    if (Array.isArray(o.slots)) { const arr = o.slots.map(Number); slotsRef.current = arr; setSlots(arr); }
    if (o.rows === undefined && !legacyRef.current) setLegacy(true);   // the server played the original board
    const ball = { path, slot: Number(o.slot), mult: Number(o.multiplier) };
    if (fxRef.current && fxRef.current.g.rows === path.length) startBall(ball);
    else { pending.current = ball; setRows(path.length); }
  }, [lastOut, startBall]);

  // ---- playing ----
  const drop = useCallback(async (): Promise<boolean> => {
    if (disabled || busy || !(amount > 0)) return false;
    const body: Record<string, unknown> = { amount };
    if (!legacy) { body.rows = rows; body.risk = risk; }
    const res = await runBet("/games/plinko", body);
    return !!res;
  }, [disabled, busy, amount, legacy, rows, risk, runBet]);

  const onPlay = () => {
    if (auto) { setAuto(false); return; }
    if (!mutedRef.current) sfx.drop(); else sfx.unlockAudio();
    void drop();
  };

  // Auto-Drop: next ball as soon as the last answer is in (balls already on the board keep falling), up to MAX_FLYING at once.
  useEffect(() => {
    if (!auto || busy || disabled || flying >= MAX_FLYING) return;
    const t = setTimeout(async () => { if (!(await drop())) setAuto(false); }, 240);
    return () => clearTimeout(t);
  }, [auto, busy, disabled, flying, drop]);

  // ---- quick stakes (the hub owns the stake) ----
  const bal = balance === null || balance === undefined ? NaN : Number(balance);
  const stakeOff = disabled || busy || !onSelectStake;
  const half = () => onSelectStake?.(Math.max(0.01, floor2(amount / 2)));
  const dbl = () => { const v = floor2(amount * 2); onSelectStake?.(Number.isFinite(bal) ? Math.min(v, floor2(bal)) : v); };
  const max = () => { if (Number.isFinite(bal) && bal > 0) onSelectStake?.(floor2(bal)); };
  const lockBoard = busy || flying > 0 || auto;
  const riskName: Record<Risk, string> = { low: s.low, med: s.med, high: s.high };

  return (
    <div className="pk">
      <div className="pk-top">
        <div className="pk-recent" role="list" aria-label={s.recent}>
          {recent.length === 0
            ? <span className="pk-hint">{s.recent}</span>
            : recent.map((r) => <span key={r.id} role="listitem" className={`pk-pill t${r.t}`}>x{fmtMult(r.m)}</span>)}
        </div>
        <SfxToggle muted={muted} onToggle={toggleMute} lang={lang} />
      </div>

      <div ref={wrapRef} className="pk-stage">
        <canvas ref={canvasRef} className="pk-canvas" width={W} height={340} role="img" aria-label={s.board} />
      </div>

      {!legacy && (
        <div className="pk-ctl">
          <div className="pk-field">
            <span>{s.risk}</span>
            <div className="pk-seg" role="group" aria-label={s.risk}>
              {RISKS.map((r) => (
                <button key={r} type="button" aria-pressed={risk === r} disabled={lockBoard} onClick={() => setRisk(r)}>{riskName[r]}</button>
              ))}
            </div>
          </div>
          <div className="pk-field">
            <span>{s.rows}</span>
            <div className="pk-seg" role="group" aria-label={s.rows}>
              {ROW_CHOICES.map((n) => (
                <button key={n} type="button" aria-pressed={rows === n} disabled={lockBoard} onClick={() => setRows(n)}>{n}</button>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="pk-row" role="group" aria-label={s.stake}>
        <button type="button" className="pk-chip" disabled={stakeOff} onClick={half}>{s.half}</button>
        <button type="button" className="pk-chip" disabled={stakeOff} onClick={dbl}>{s.dbl}</button>
        <button type="button" className="pk-chip" disabled={stakeOff || !Number.isFinite(bal) || !(bal > 0)} onClick={max}>{s.max}</button>
        <button
          type="button"
          className={"pk-auto" + (auto ? " on" : "")}
          aria-pressed={auto}
          disabled={disabled}
          onClick={() => { if (!auto && !mutedRef.current) sfx.drop(); setAuto(!auto); }}
        >
          <i aria-hidden="true" />{s.auto}
        </button>
      </div>

      <button
        type="button"
        className={"pk-play" + (auto ? " stop" : "")}
        disabled={auto ? false : disabled || busy || !(amount > 0)}
        onClick={onPlay}
      >
        <span>{auto ? s.stop : s.play}</span>
      </button>
    </div>
  );
}
