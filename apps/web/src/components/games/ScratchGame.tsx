"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/firebase";
import type { GameProps } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { scratchNoise } from "./scratchAudio";
import { buzz, calm, money } from "./zxkit";
import "./batch1.css";
import "./zx.css";
import "./keno-scratch.css";
import "./scratch.css";

// Scratch Match, gold & emerald arcade ticket.
// The server settles the card first (POST /games/scratch): grid, winning symbol, multiplier, payout and balance all come from it,
// so the round still verifies with GET /games/verify/:roundId. This screen only rubs the foil off what the server already decided.
// Foil = one <canvas> per square (destination-out), no images, no external requests. Symbol "s1".."s6" is drawn as an SVG icon.

const TEXT = {
  en: {
    title: "Scratch Match", winning: "Winning symbol", player: "Your squares",
    totalBet: "Total Bet", balance: "Balance", win: "Win",
    scratchAll: "SCRATCH ALL", buy: "BUY TICKET", newCard: "BUY TICKET",
    noWin: "No winning symbol", top: "TOP PRIZE",
    rules: "Rub the foil. Match 3 squares with the winning symbol to win its prize.", drag: "Rub with your finger or tap a square to scratch it.",
    hint: "Buy a ticket, then scratch it.", nice: "NICE WIN!", bigw: "BIG WIN!", lose: "No match this time", wait: "Printing ticket",
    legend: "Match 3 to win", card: "Scratch ticket", recent: "Recent tickets", half: "½", dbl: "2x", max: "Max", chips: "Bet chips",
  },
  am: {
    title: "ፋቅ እና አመሳስል", winning: "አሸናፊ ምልክት", player: "የእርስዎ ካሬዎች",
    totalBet: "ጠቅላላ ውርርድ", balance: "ቀሪ ሂሳብ", win: "ሽልማት",
    scratchAll: "ሁሉንም ፋቅ", buy: "ትኬት ግዛ", newCard: "ትኬት ግዛ",
    noWin: "አሸናፊ ምልክት የለም", top: "ትልቁ ሽልማት",
    rules: "ወርቃማውን ሽፋን ይፋቁ። ከአሸናፊው ምልክት ጋር 3 ካሬዎች ካመሳሰሉ ሽልማቱን ያሸንፋሉ።", drag: "በጣትዎ ይፋቁ ወይም ካሬን ይንኩ።",
    hint: "ትኬት ይግዙና ይፋቁት።", nice: "ጥሩ ድል!", bigw: "ትልቅ ድል!", lose: "በዚህ ጊዜ አልተመሳሰለም", wait: "ትኬት በማተም ላይ",
    legend: "3 ተመሳሳይ ያገናኙ", card: "የመፋቂያ ትኬት", recent: "የቅርብ ትኬቶች", half: "½", dbl: "2x", max: "ሁሉ", chips: "የውርርድ ቺፖች",
  },
};

// Used only until GET /games/scratch/odds answers (the same list the server pays from).
const FALLBACK_PRIZES = [2, 5, 10, 50, 200, 1000];
const CELLS = 9;
const STRIP = 9;          // index of the winning-symbol strip among the 10 foils
const FOILS = 10;
const BRUSH = 16;         // foil rubbed away per touch, in canvas px (radius)
const AUTO_CLEAR = 0.55;  // a square clears itself once this share of its foil is gone

const num = (sym: unknown): number => Math.max(1, Math.min(6, Number(String(sym).slice(1)) || 1)); // "s1".."s6" -> 1..6

/** Crisp vector symbols: coin, star, 777, gold bars, diamond, crown. */
function SymIcon({ n, size = 40 }: { n: number; size?: number }) {
  const gold = "#f5c518", rim = "#9a6a00";
  return (
    <svg className="sc-icon" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      {n === 1 && (<><circle cx="24" cy="24" r="18" fill={gold} stroke={rim} strokeWidth="3" /><circle cx="24" cy="24" r="12.5" fill="none" stroke="#fff3b0" strokeWidth="1.5" /><text x="24" y="31" textAnchor="middle" fontSize="20" fontWeight="900" fill={rim} fontFamily="Georgia,serif">$</text></>)}
      {n === 2 && <polygon points="24,3 30,17 45,18 33,28 37,43 24,35 11,43 15,28 3,18 18,17" fill={gold} stroke={rim} strokeWidth="2.5" strokeLinejoin="round" />}
      {n === 3 && <text x="24" y="33" textAnchor="middle" fontSize="25" fontWeight="900" fill="#e11d2e" stroke="#7f0d19" strokeWidth="1.2" fontFamily="Georgia,serif" letterSpacing="-1">777</text>}
      {n === 4 && (<><polygon points="4,40 8,29 24,29 28,40" fill="#fbd34d" stroke={rim} strokeWidth="2" strokeLinejoin="round" /><polygon points="20,40 24,29 40,29 44,40" fill="#f5c518" stroke={rim} strokeWidth="2" strokeLinejoin="round" /><polygon points="12,29 16,18 32,18 36,29" fill="#ffe27a" stroke={rim} strokeWidth="2" strokeLinejoin="round" /></>)}
      {n === 5 && (<><polygon points="24,5 40,17 24,43 8,17" fill="#34d399" stroke="#047857" strokeWidth="2.5" strokeLinejoin="round" /><polyline points="8,17 40,17 M16,17 24,43 M32,17 24,43 M16,17 24,5 32,17" fill="none" stroke="#d1fae5" strokeWidth="1.5" strokeLinejoin="round" /></>)}
      {n === 6 && (<><polygon points="5,37 7,13 17,24 24,9 31,24 41,13 43,37" fill={gold} stroke={rim} strokeWidth="2.5" strokeLinejoin="round" /><rect x="5" y="34" width="38" height="7" rx="2" fill="#e0a800" stroke={rim} strokeWidth="2" /><circle cx="7" cy="12" r="3" fill="#ef4444" /><circle cx="24" cy="8" r="3" fill="#38bdf8" /><circle cx="41" cy="12" r="3" fill="#ef4444" /></>)}
    </svg>
  );
}

// ---- foil (canvas) helpers ----
function paintFoil(cv: HTMLCanvasElement, idx: number) {
  const strip = idx === STRIP;
  const r = cv.getBoundingClientRect();
  const w = Math.max(40, Math.round(r.width)), h = Math.max(30, Math.round(r.height));
  cv.width = w; cv.height = h;
  const c = cv.getContext("2d");
  if (!c) return;
  c.globalCompositeOperation = "source-over";
  const gd = c.createLinearGradient(0, 0, w, h);
  if (strip) { gd.addColorStop(0, "#f1f4fa"); gd.addColorStop(0.45, "#98a4be"); gd.addColorStop(0.6, "#dfe5f1"); gd.addColorStop(1, "#8794b0"); }
  else { gd.addColorStop(0, "#fff0a8"); gd.addColorStop(0.4, "#d9a62e"); gd.addColorStop(0.6, "#f7dc7a"); gd.addColorStop(1, "#b9811c"); }
  c.fillStyle = gd; c.fillRect(0, 0, w, h);
  for (let i = 0, n = Math.floor((w * h) / 90); i < n; i++) { c.fillStyle = Math.random() < 0.5 ? "rgba(255,255,255,.28)" : "rgba(0,0,0,.09)"; c.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5); }
  c.strokeStyle = "rgba(255,255,255,.33)"; c.lineWidth = 6;
  for (let x = -h; x < w; x += 34) { c.beginPath(); c.moveTo(x, h); c.lineTo(x + h, 0); c.stroke(); }
  const em = strip ? "★   $   ★" : idx % 2 === 0 ? "$" : "★";
  c.font = `900 ${Math.round(Math.min(h * 0.58, strip ? 30 : 44))}px Georgia,serif`;
  c.textAlign = "center"; c.textBaseline = "middle";
  c.fillStyle = "rgba(255,255,255,.75)"; c.fillText(em, w / 2 - 1.2, h / 2 - 1.2);
  c.fillStyle = "rgba(80,48,0,.55)"; c.fillText(em, w / 2 + 1.2, h / 2 + 1.2);
  c.fillStyle = strip ? "rgba(104,116,148,.95)" : "rgba(172,116,18,.95)"; c.fillText(em, w / 2, h / 2);
  c.strokeStyle = "rgba(255,255,255,.65)"; c.lineWidth = 2; c.strokeRect(1, 1, w - 2, h - 2);
}
function erase(cv: HTMLCanvasElement, x0: number, y0: number, x1: number, y1: number) {
  const c = cv.getContext("2d");
  if (!c) return;
  c.globalCompositeOperation = "destination-out";
  c.lineWidth = BRUSH * 2; c.lineCap = "round"; c.lineJoin = "round";
  c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1 + 0.01, y1); c.stroke();
}
function clearedShare(cv: HTMLCanvasElement): number {
  const c = cv.getContext("2d");
  if (!c || !cv.width || !cv.height) return 0;
  const w = cv.width, h = cv.height;
  const d = c.getImageData(0, 0, w, h).data;
  let n = 0, t = 0;
  for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) { t++; if (d[(y * w + x) * 4 + 3]! < 128) n++; }
  return t ? n / t : 0;
}

type Part = { x: number; y: number; vx: number; vy: number; age: number; max: number; kind: 0 | 1; r: number; rot: number; spin: number; col: string };
const SPARK_COLS = ["#fff7c2", "#ffd84d", "#ffffff", "#e8eefc", "#f3b81c"];

export default function ScratchGame({ amount, busy, disabled, lang, lastOut, runBet, balance, onSelectStake }: GameProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [prizes, setPrizes] = useState<{ symbol: string; multiplier: number; chance: number }[] | null>(null);
  const [winChance, setWinChance] = useState<number | null>(null);
  const [card, setCard] = useState<any>(null);                           // the settled round we are scratching
  const [open, setOpen] = useState<boolean[]>(() => new Array(FOILS).fill(false));
  const [bal, setBal] = useState<number | null>(null);                   // balance shown in the counter
  const [sweep, setSweep] = useState(false);
  const [hist, setHist] = useState<{ w: boolean; m: number }[]>([]);
  const openRef = useRef<boolean[]>(new Array(FOILS).fill(false));       // synchronous copy: a rub and a tap never count twice
  const canv = useRef<(HTMLCanvasElement | null)[]>([]);
  const segs = useRef<number[]>(new Array(FOILS).fill(0));
  const pressing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const start = useRef<{ x: number; y: number; t: number; moved: number } | null>(null);
  const done = useRef(false);
  const ticketRef = useRef<HTMLDivElement>(null);
  const fx = useRef<HTMLCanvasElement>(null);
  const parts = useRef<Part[]>([]);
  const raf = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => { timers.current.push(setTimeout(fn, ms)); };

  useEffect(() => {
    let live = true;
    api("/games/scratch/odds").then((o: any) => { if (live) { setPrizes(o.prizes); setWinChance(typeof o.winChance === "number" ? o.winChance : null); } }).catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => () => { timers.current.forEach(clearTimeout); if (raf.current) cancelAnimationFrame(raf.current); }, []);

  const wasBusy = useRef(false);
  useEffect(() => { if (busy && !wasBusy.current) play("tap"); wasBusy.current = busy; }, [busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const setAll = (v: boolean) => {
    openRef.current = new Array(FOILS).fill(v);
    setOpen(openRef.current.slice());
  };

  // ---- sparkles and coin shower: one overlay canvas, animated only while there are particles ----
  const pump = () => {
    if (raf.current) return;
    const tick = () => {
      const cv = fx.current;
      const c = cv?.getContext("2d");
      if (!cv || !c) { raf.current = 0; return; }
      c.clearRect(0, 0, cv.width, cv.height);
      const next: Part[] = [];
      for (const p of parts.current) {
        p.age++; p.x += p.vx; p.y += p.vy; p.rot += p.spin;
        p.vy += p.kind === 1 ? 0.12 : 0.18;
        if (p.age >= p.max || p.y > cv.height + 30) continue;
        next.push(p);
        const a = Math.max(0, 1 - p.age / p.max);
        c.globalAlpha = p.kind === 1 ? Math.min(1, a * 2.2) : a;
        if (p.kind === 0) {
          c.fillStyle = p.col; c.save(); c.translate(p.x, p.y); c.rotate(p.rot); c.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); c.restore();
        } else {
          const sx = Math.abs(Math.cos(p.rot));
          c.save(); c.translate(p.x, p.y); c.scale(Math.max(0.12, sx), 1);
          c.beginPath(); c.arc(0, 0, p.r, 0, Math.PI * 2); c.fillStyle = "#fcd34d"; c.fill();
          c.lineWidth = 2; c.strokeStyle = "#b45309"; c.stroke();
          if (sx > 0.5) { c.fillStyle = "#b45309"; c.font = `900 ${Math.round(p.r * 1.2)}px Georgia,serif`; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("$", 0, 1); }
          c.restore();
        }
      }
      c.globalAlpha = 1;
      parts.current = next;
      raf.current = next.length ? requestAnimationFrame(tick) : 0;
      if (!next.length) c.clearRect(0, 0, cv.width, cv.height);
    };
    raf.current = requestAnimationFrame(tick);
  };
  const syncFx = (): { w: number; h: number } | null => {
    const t = ticketRef.current, cv = fx.current;
    if (!t || !cv) return null;
    const r = t.getBoundingClientRect();
    const w = Math.round(r.width), h = Math.round(r.height);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    return { w, h };
  };
  const sparkle = (cx: number, cy: number) => {
    const t = ticketRef.current;
    if (!t || calm() || !syncFx()) return;
    const r = t.getBoundingClientRect();
    for (let i = 0; i < 2 && parts.current.length < 140; i++) {
      parts.current.push({ x: cx - r.left, y: cy - r.top, vx: (Math.random() - 0.5) * 3, vy: -Math.random() * 2.2 - 0.4, age: 0, max: 28 + Math.random() * 16, kind: 0, r: 1.6 + Math.random() * 2, rot: Math.random() * 6, spin: (Math.random() - 0.5) * 0.4, col: SPARK_COLS[Math.floor(Math.random() * SPARK_COLS.length)]! });
    }
    pump();
  };
  const coinShower = (n: number) => {
    const d = syncFx();
    if (!d || calm()) return;
    for (let i = 0; i < n; i++) {
      parts.current.push({ x: Math.random() * d.w, y: -Math.random() * d.h * 0.7 - 10, vx: (Math.random() - 0.5) * 1.6, vy: 1.5 + Math.random() * 2.5, age: 0, max: 150 + Math.random() * 60, kind: 1, r: 7 + Math.random() * 5, rot: Math.random() * 6, spin: 0.12 + Math.random() * 0.2, col: "" });
    }
    pump();
  };

  // ---- foil painting: whenever a ticket starts or is thrown away ----
  useEffect(() => {
    if (calm()) return;
    segs.current = new Array(FOILS).fill(0);
    for (let i = 0; i < FOILS; i++) { const cv = canv.current[i]; if (cv) paintFoil(cv, i); }
  }, [card]);

  // A new settled card arrives: everything covered (already uncovered for reduced motion / data saver).
  useEffect(() => {
    if (lastOut?.game !== "scratch" || busy || !Array.isArray(lastOut.grid)) return;
    done.current = false;
    setCard(lastOut);
    setAll(calm());
    // The server sends the balance AFTER the card. Until the card is uncovered the counter shows the balance before it.
    const after = Number(lastOut.balance), bet = Number(lastOut.bet), pay = Number(lastOut.payout);
    if (Number.isFinite(after) && Number.isFinite(bet) && Number.isFinite(pay)) setBal(calm() ? after : Math.round((after + bet - pay) * 100) / 100);
  }, [lastOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const allOpen = !!card && open.every(Boolean);
  useEffect(() => {
    if (!card || !allOpen || done.current) return;
    done.current = true;
    const after = Number(card.balance);
    if (Number.isFinite(after)) setBal(after);
    const won = card.status === "won";
    setHist((h) => [{ w: won, m: Number(card.multiplier) || 0 }, ...h].slice(0, 8));
    if (won) {
      play("fanfare");
      buzz([20, 30, 20]);
      coinShower(Number(card.multiplier) >= 10 ? 70 : 38);
    } else play(card.status === "push" ? "push" : "lose");
  }, [allOpen, card]); // eslint-disable-line react-hooks/exhaustive-deps

  const reveal = (i: number) => {
    if (!card || i < 0 || i >= FOILS || openRef.current[i]) return;
    openRef.current[i] = true;
    const cv = canv.current[i];
    if (cv) cv.getContext("2d")?.clearRect(0, 0, cv.width, cv.height);
    if (!mutedRef.current) play("chime", openRef.current.filter(Boolean).length);
    setOpen(openRef.current.slice());
  };

  const foilAt = (x: number, y: number): number => {
    for (let i = 0; i < FOILS; i++) {
      const cv = canv.current[i];
      if (!cv || openRef.current[i]) continue;
      const r = cv.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i;
    }
    return -1;
  };
  const rub = (x0: number, y0: number, x1: number, y1: number) => {
    let touched = false;
    for (let i = 0; i < FOILS; i++) {
      if (openRef.current[i]) continue;
      const cv = canv.current[i];
      if (!cv) continue;
      const r = cv.getBoundingClientRect();
      if (Math.max(x0, x1) < r.left - BRUSH || Math.min(x0, x1) > r.right + BRUSH || Math.max(y0, y1) < r.top - BRUSH || Math.min(y0, y1) > r.bottom + BRUSH) continue;
      const sx = cv.width / (r.width || 1), sy = cv.height / (r.height || 1);
      erase(cv, (x0 - r.left) * sx, (y0 - r.top) * sy, (x1 - r.left) * sx, (y1 - r.top) * sy);
      touched = true;
      segs.current[i] = (segs.current[i] ?? 0) + 1;
      if (segs.current[i]! % 4 === 0 && clearedShare(cv) >= AUTO_CLEAR) reveal(i);
    }
    return touched;
  };

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!card || allOpen || sweep) return;
    pressing.current = true;
    last.current = { x: e.clientX, y: e.clientY };
    start.current = { x: e.clientX, y: e.clientY, t: Date.now(), moved: 0 };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    if (rub(e.clientX, e.clientY, e.clientX, e.clientY)) { sparkle(e.clientX, e.clientY); if (!mutedRef.current) scratchNoise(4); }
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pressing.current || !last.current || !card) return;
    const { x, y } = last.current;
    const dist = Math.hypot(e.clientX - x, e.clientY - y);
    if (start.current) start.current.moved += dist;
    if (rub(x, y, e.clientX, e.clientY)) {
      sparkle(e.clientX, e.clientY);
      if (!mutedRef.current) scratchNoise(dist);
    }
    last.current = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    // a quick tap uncovers the square under the finger
    const st = start.current;
    if (pressing.current && st && st.moved < 8 && Date.now() - st.t < 350 && card) {
      const k = foilAt(e.clientX, e.clientY);
      if (k >= 0) { sparkle(e.clientX, e.clientY); reveal(k); }
    }
    pressing.current = false; last.current = null; start.current = null;
  };

  const scratchAll = () => {
    if (!card || allOpen || sweep) return;
    play("tap");
    setSweep(true);
    later(() => {
      setSweep(false);
      for (let i = 0; i < FOILS; i++) { const cv = canv.current[i]; if (cv) cv.getContext("2d")?.clearRect(0, 0, cv.width, cv.height); }
      if (!mutedRef.current) play("chime", 3);
      setAll(true);
    }, calm() ? 0 : 480);
  };

  const mult = (sym: string): number => {
    const p = prizes?.find((x) => x.symbol === sym);
    return p ? p.multiplier : FALLBACK_PRIZES[num(sym) - 1]!;
  };
  const stake = card ? Number(card.bet) || amount : amount;
  const winSym: string | null = card && card.win === true && typeof card.symbol === "string" ? card.symbol : null;
  const grid: (string | null)[] = card ? card.grid : new Array(CELLS).fill(null);
  const live = !!card && !allOpen;
  const stripOpen = open[STRIP]!;
  const winAmount = allOpen ? Number(card.payout ?? 0) : 0;
  const topMult = Math.max(...(prizes?.map((p) => p.multiplier) ?? FALLBACK_PRIZES));
  const bigWin = allOpen && card?.status === "won" && Number(card.multiplier) >= 10;

  const bn = balance == null ? null : Number(balance);
  const cap = bn != null && isFinite(bn) ? Math.floor(bn) : null;
  const chipsOff = live || busy || disabled || !onSelectStake;
  const pick = (v: number) => { if (onSelectStake && v >= 1) onSelectStake(v); };

  const foil = (i: number) => (
    <canvas ref={(el) => { canv.current[i] = el; }} className={"sc-foil" + (open[i] ? " gone" : "")} aria-hidden="true" />
  );

  return (
    <div className="zx sc">
      <div className="zx-head"><span className="zx-tag">{s.title}</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>

      <div className="sc-frame">
        <div className="sc-top">
          <small>{s.top}</small>
          <b className="tabular">{money(stake * topMult)}</b>
          <span>{topMult}x</span>
        </div>
        <p className="sc-rules">{s.rules}</p>

        {allOpen && card && (
          <div className={"sc-banner " + (card.status === "won" ? (bigWin ? "big" : "win") : card.status === "push" ? "push" : "lose")} role="status">
            {card.status === "won" ? <strong>{bigWin ? s.bigw : s.nice}</strong> : <strong>{s.lose}</strong>}
            <span>{card.multiplier > 0 && <small>{card.multiplier}x </small>}<b className="tabular">{money(Number(card.payout ?? 0))}</b></span>
          </div>
        )}

        <div className="sc-ticket" ref={ticketRef}>
          <div className={"sc-board" + (live ? " live" : "") + (sweep ? " sweep" : "")} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
            <div className="sc-sec">{s.winning}</div>
            <div className={"sc-strip" + (stripOpen ? " open" : "")} aria-label={s.winning}>
              {card && (winSym ? (
                <span className="sc-win"><SymIcon n={num(winSym)} size={34} /><b className="tabular">{money(stake * mult(winSym))}</b></span>
              ) : (
                <span className="sc-none">{s.noWin}</span>
              ))}
              {foil(STRIP)}
            </div>

            <div className="sc-sec">{s.player}</div>
            <div className="sc-grid" role="group" aria-label={s.card}>
              {grid.map((sym, i) => {
                const isOpen = !!card && open[i];
                const hit = isOpen && winSym !== null && sym === winSym && stripOpen;
                return (
                  <div key={i} className={"sc-cell" + (hit ? " hit" : allOpen && winSym !== null ? " dim" : "")} aria-label={isOpen && sym !== null ? `${num(sym)} · ${money(stake * mult(sym))}` : undefined}>
                    {card && sym !== null && (
                      <span className="sc-face"><SymIcon n={num(sym)} /><span className="sc-pz tabular">{money(stake * mult(sym))}</span></span>
                    )}
                    {foil(i)}
                  </div>
                );
              })}
            </div>
          </div>
          <canvas ref={fx} className="sc-fx" aria-hidden="true" />
        </div>
        <p className="sc-note">{busy ? s.wait : live ? s.drag : s.hint}</p>

        <div className="sc-stats">
          <div><span className="zx-k">{s.totalBet}</span><b className="tabular">{money(stake)}</b></div>
          <div><span className="zx-k">{s.balance}</span><b className="tabular">{bal === null ? "—" : money(bal)}</b></div>
          <div><span className="zx-k">{s.win}</span><b className={"tabular" + (winAmount > 0 ? " on" : "")}>{money(winAmount)}</b></div>
        </div>

        {prizes && (
          <>
            <div className="zx-k sc-lgh">{s.legend}{winChance !== null ? ` · ${winChance.toFixed(1)}%` : ""}</div>
            <div className="sc-legend">
              {prizes.map((p) => (
                <div key={p.symbol} className={"sc-lg" + (allOpen && winSym === p.symbol ? " on" : "")}>
                  <SymIcon n={num(p.symbol)} size={24} /><span>{p.multiplier}x</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {hist.length > 0 && (
        <div className="sc-hist" aria-label={s.recent}>
          {hist.map((h, i) => <span key={i} className={"sc-pill" + (h.w ? " w" : "")}>{h.w ? `${h.m}x` : "0"}</span>)}
        </div>
      )}

      <div className="sc-rack" role="group" aria-label={s.chips}>
        <button type="button" className="sc-chip c1" disabled={chipsOff || amount < 2} onClick={() => pick(Math.max(1, Math.floor(amount / 2)))}><span>{s.half}</span></button>
        <button type="button" className="sc-chip c2" disabled={chipsOff || !(amount > 0)} onClick={() => pick(cap != null ? Math.max(1, Math.min(amount * 2, cap)) : amount * 2)}><span>{s.dbl}</span></button>
        <button type="button" className="sc-chip c3" disabled={chipsOff || cap == null || cap < 1} onClick={() => cap != null && pick(cap)}><span>{s.max}</span></button>
        <div className="sc-stake"><small>{s.totalBet}</small><b className="tabular">{money(amount)}</b></div>
      </div>

      {live ? (
        <button type="button" className="sc-cta all" disabled={sweep} onClick={scratchAll}>✨ {s.scratchAll}</button>
      ) : (
        <button type="button" className="sc-cta buy" disabled={disabled || busy || !(amount > 0)}
          onClick={() => { setCard(null); setAll(false); runBet("/games/scratch", { amount }); }}>
          🎟️ {card ? s.newCard : s.buy}
        </button>
      )}
    </div>
  );
}
