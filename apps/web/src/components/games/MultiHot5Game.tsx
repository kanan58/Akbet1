"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameProps } from "./types";
import { api } from "../../lib/firebase";
import { StatusBadge, StatusNotice, fmt } from "../../ui";
import "./multihot5.css";

type SymbolId = "lemon" | "cherry" | "plum" | "bell" | "grapes" | "bar" | "seven";
const SYMBOLS: SymbolId[] = ["lemon", "cherry", "plum", "bell", "grapes", "bar", "seven"];
const DEFAULT_GRID: SymbolId[][] = [
  ["cherry", "bar", "lemon"],
  ["bell", "seven", "plum"],
  ["lemon", "grapes", "cherry"],
];

type Line = { lineIndex: number; cells: number[]; symbol: SymbolId; payoutMultiplier: number };
type Result = {
  roundId: string; bet: number; payout: number; multiplier: number; status: string;
  lines: Line[]; multiHot: boolean; roll: number; paytable?: Record<string, number>; proof?: any;
  deduplicated: boolean; balance: number;
};
type ReelMode = "still" | "spin" | "drop";

const TEXT = {
  en: {
    spin: "SPIN", spinning: "SPINNING...", multiHot: "MULTI HOT", stake: "Stake", min: "Min", max: "Max",
    quick: "Quick spin", soundOn: "Sound on", soundOff: "Muted", range: "Stake range", balance: "Balance",
    requestCoins: "Request Coins from Agent",
    insufficient: "Your balance is lower than this stake. Lower the stake or request coins from an agent.",
    outOfRange: "Stake must be between", failed: "The spin did not go through. If your balance changed, check History. Tap SPIN to try again.",
    youWon: "YOU WON", noWin: "No win this spin", push: "PUSH – stake returned", bet: "Bet", net: "Net",
    boost: "MULTI HOT", maxWin: "Maximum win per bet applied.", recovered: "Your earlier spin was recovered – you were not charged twice.",
    paytable: "How it pays", rules: "3 matching symbols on a line win. 5 lines: top, middle and bottom rows plus 2 diagonals. Every spin the bottom bar lands on 1x to 5x and multiplies your line wins. A lemon line returns your stake.",
    details: "Round proof", seedHash: "Seed hash", seed: "Seed", hmac: "HMAC",
    lines: ["Top row", "Middle row", "Bottom row", "Diagonal ↘", "Diagonal ↗"], reels: "Multi Hot 5 reels",
    barLabel: "Multiplier bar 1x-5x", recent: "Recent spins", auto: "Auto x10", autoStop: "Stop auto", line: "Line",
    autoNote: "Auto-spin plays up to 10 spins and stops on a big win, an error or a low balance.",
  },
  am: {
    spin: "አሽከርክር", spinning: "በማሽከርከር ላይ...", multiHot: "መልቲ ሆት", stake: "ውርርድ", min: "ዝቅተኛ", max: "ከፍተኛ",
    quick: "ፈጣን", soundOn: "ድምጽ በርቷል", soundOff: "ድምጽ ጠፍቷል", range: "የውርርድ ክልል", balance: "ቀሪ ሂሳብ",
    requestCoins: "ከወኪል ሳንቲም ጠይቅ",
    insufficient: "ቀሪ ሂሳብዎ ከዚህ ውርርድ ያነሰ ነው። ውርርዱን ይቀንሱ ወይም ከወኪል ሳንቲም ይጠይቁ።",
    outOfRange: "ውርርድ በዚህ ክልል ውስጥ መሆን አለበት", failed: "ማሽከርከሩ አልተሳካም። ቀሪ ሂሳብዎ ከተቀየረ ታሪክን ይመልከቱ። እንደገና ለመሞከር አሽከርክር ይጫኑ።",
    youWon: "አሸንፈዋል", noWin: "በዚህ ጊዜ አላሸነፉም", push: "እኩል – ውርርድዎ ተመልሷል", bet: "ውርርድ", net: "ትርፍ",
    boost: "መልቲ ሆት", maxWin: "ከፍተኛው የአሸናፊነት ገደብ ተተግብሯል።", recovered: "ቀዳሚው ማሽከርከርዎ ተመልሷል – ሁለት ጊዜ አልተከፈለብዎትም።",
    paytable: "እንዴት ይከፍላል", rules: "በመስመር ላይ 3 ተመሳሳይ ምልክቶች ያሸንፋሉ። 5 መስመሮች፡ ላይኛው፣ መካከለኛው እና ታችኛው ረድፍ ከ2 ሰያፎች ጋር። በእያንዳንዱ ማሽከርከር የታችኛው መስመር ከ1x እስከ 5x ላይ ይቆማል፤ የመስመር ድልዎን ያባዛል። የሎሚ መስመር ውርርድዎን ይመልሳል።",
    details: "የዙር ማረጋገጫ", seedHash: "Seed hash", seed: "Seed", hmac: "HMAC",
    lines: ["ላይኛው ረድፍ", "መካከለኛ ረድፍ", "ታችኛው ረድፍ", "ሰያፍ ↘", "ሰያፍ ↗"], reels: "የመልቲ ሆት 5 ሪሎች",
    barLabel: "የማባዣ መስመር 1x-5x", recent: "የቅርብ ጊዜ ማሽከርከሮች", auto: "ራስ-ሰር x10", autoStop: "ራስ-ሰር አቁም", line: "መስመር",
    autoNote: "ራስ-ሰር እስከ 10 ጊዜ ያሽከረክራል፤ ትልቅ ድል፣ ስህተት ወይም ዝቅተኛ ሂሳብ ሲኖር ይቆማል።",
  },
};

// ---------- tiny synthesized sound (no audio files = zero extra bandwidth) ----------
let actx: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    if (!actx) {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
    }
    if (actx && actx.state === "suspended") void actx.resume();
    return actx;
  } catch { return null; }
}
function beep(freq: number, dur: number, type: OscillatorType = "sine", vol = 0.05, delay = 0, slideTo?: number) {
  const c = audio();
  if (!c) return;
  try {
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.03);
  } catch { /* sound is optional */ }
}
const SFX = {
  start: () => beep(220, 0.2, "triangle", 0.05, 0, 460),
  tick: () => beep(900, 0.03, "square", 0.012),
  stop: () => beep(150, 0.1, "sine", 0.07),
  win: (big: boolean) => [523, 659, 784, ...(big ? [1047, 1319] : [1047])].forEach((f, i) => beep(f, 0.16, "triangle", 0.06, i * 0.09)),
  push: () => { beep(440, 0.12, "sine", 0.04); beep(440, 0.12, "sine", 0.04, 0.15); },
  lose: () => { beep(260, 0.16, "sine", 0.035); beep(200, 0.22, "sine", 0.035, 0.14); },
  error: () => beep(120, 0.3, "sawtooth", 0.04),
  lock: () => beep(1250, 0.05, "square", 0.03),
  boost: (m: number) => [392, 523, 659, 784, 988].slice(0, Math.max(2, Math.min(5, m))).forEach((f, i) => beep(f, 0.14, "triangle", 0.06, i * 0.07)),
};

// ---------- small helpers ----------
const PREF_SOUND = "akbet.mh5.sound";
const PREF_QUICK = "akbet.mh5.quick";
const readPref = (k: string, def: boolean) => { try { const v = localStorage.getItem(k); return v === null ? def : v === "1"; } catch { return def; } };
const writePref = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* ignore */ } };
const round2 = (n: number) => Math.round(n * 100) / 100;
const LEGACY: Record<string, SymbolId> = { blueberry: "plum", orange: "bell" }; // rounds played before the 777 / bell / plum reel
const sym = (x: any): SymbolId => (SYMBOLS.includes(x) ? x : LEGACY[x] ?? "lemon");
const clampRoll = (x: any): number => { const n = Math.round(Number(x)); return n >= 1 && n <= 5 ? n : 1; };
const toCols = (grid: any[][]): SymbolId[][] =>
  [0, 1, 2].map((c) => [0, 1, 2].map((r) => sym(grid?.[r]?.[c])));
const buildStrip = (): SymbolId[] => {
  const a = [...SYMBOLS];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return [...a, ...a]; // 12 cells; the CSS loop scrolls exactly half = seamless
};

function Sprite() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
      <defs>
        <symbol id="mh5x-lemon" viewBox="0 0 48 48">
          <ellipse cx="24" cy="26" rx="15" ry="12" fill="#facc15" stroke="#ca8a04" strokeWidth="2" />
          <ellipse cx="19" cy="22" rx="4" ry="2.2" fill="#fef08a" opacity="0.85" />
          <path d="M26 14c3-5 9-5 11-2-3 4-7 4-11 2z" fill="#22c55e" />
        </symbol>
        <symbol id="mh5x-cherry" viewBox="0 0 48 48">
          <path d="M18 28c1-9 6-15 11-18M31 30c-1-8-1-14-2-20" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="17" cy="31" r="8" fill="#ef4444" stroke="#991b1b" strokeWidth="1.8" />
          <circle cx="31" cy="32" r="8" fill="#dc2626" stroke="#991b1b" strokeWidth="1.8" />
          <circle cx="14.5" cy="28.5" r="2" fill="#fca5a5" />
          <circle cx="28.5" cy="29.5" r="2" fill="#fca5a5" />
        </symbol>
        <symbol id="mh5x-plum" viewBox="0 0 48 48">
          <path d="M24 13c0-3 2-5 5-6" fill="none" stroke="#22c55e" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M27 9c3-3 8-2 9 1-3 3-7 3-9-1z" fill="#22c55e" />
          <circle cx="24" cy="28" r="14" fill="#9d2a8f" stroke="#5b1456" strokeWidth="2" />
          <path d="M24 15c-1 6-1 17 0 26" fill="none" stroke="#6b1b64" strokeWidth="1.4" opacity="0.6" />
          <ellipse cx="18.5" cy="23" rx="3.2" ry="5" fill="#d98ad0" opacity="0.7" transform="rotate(-20 18.5 23)" />
        </symbol>
        <symbol id="mh5x-bell" viewBox="0 0 48 48">
          <path d="M24 7c-1.6 0-3 1.2-3 3-5 1.4-8 5.6-8 11v7l-4 5h30l-4-5v-7c0-5.4-3-9.6-8-11 0-1.8-1.4-3-3-3z" fill="#facc15" stroke="#a16207" strokeWidth="2" strokeLinejoin="round" />
          <path d="M17 20c0-3 2-5.5 5-6.5" fill="none" stroke="#fef9c3" strokeWidth="2.4" strokeLinecap="round" opacity="0.9" />
          <circle cx="24" cy="39" r="3.8" fill="#f59e0b" stroke="#a16207" strokeWidth="1.8" />
        </symbol>
        <symbol id="mh5x-grapes" viewBox="0 0 48 48">
          <path d="M24 9v6" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="19" cy="20" r="5" fill="#9333ea" /><circle cx="29" cy="20" r="5" fill="#a855f7" />
          <circle cx="15" cy="27" r="5" fill="#7e22ce" /><circle cx="24" cy="27" r="5" fill="#a855f7" />
          <circle cx="33" cy="27" r="5" fill="#9333ea" /><circle cx="20" cy="34" r="5" fill="#9333ea" />
          <circle cx="28" cy="34" r="5" fill="#7e22ce" />
        </symbol>
        <symbol id="mh5x-bar" viewBox="0 0 48 48">
          <rect x="4" y="13" width="40" height="22" rx="6" fill="#1e293b" stroke="#f5b301" strokeWidth="2.2" />
          <text x="24" y="29" textAnchor="middle" fill="#f5b301" fontSize="13" fontWeight="900" letterSpacing="1">BAR</text>
        </symbol>
        <symbol id="mh5x-seven" viewBox="0 0 48 48">
          <rect x="3" y="5" width="42" height="38" rx="8" fill="#fff7e0" stroke="#f5b301" strokeWidth="2.4" />
          <path d="M12 13h25l-2.5 6.5L25 38h-8.5l11-18.5H12z" fill="#e11d2e" stroke="#7f0d18" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M14 15.5h19" stroke="#ff8a95" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
        </symbol>
      </defs>
    </svg>
  );
}
const Icon = ({ s }: { s: SymbolId }) => (
  <svg viewBox="0 0 48 48" className="mh5x-sym" role="img" aria-label={s}><use href={`#mh5x-${s}`} /></svg>
);

export interface MultiHotProps extends GameProps {
  balance: string | null;
  onSelectStake: (v: number) => void;
  onRequestCoins: () => void;
  setBalance: (b: number) => void;   // show a balance in the page header
  reloadBalance: () => void;         // re-read the real balance from the server
  onSettled: () => void;             // refresh history after the reels stop
}

export default function MultiHot5Game(props: MultiHotProps) {
  const { amount, busy, disabled, lang, runBet, balance, onSelectStake, onRequestCoins, setBalance, reloadBalance, onSettled } = props;
  const s = TEXT[lang];

  const [limits, setLimits] = useState({ min: 10, max: 200 });
  const [phase, setPhase] = useState<"idle" | "spinning" | "stopping">("idle");
  const [cols, setCols] = useState<SymbolId[][]>(() => toCols(DEFAULT_GRID));
  const [reels, setReels] = useState<ReelMode[]>(["still", "still", "still"]);
  const [spinKey, setSpinKey] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [sound, setSound] = useState(() => readPref(PREF_SOUND, false)); // off by default: considerate in public places
  const [quick, setQuick] = useState(() => readPref(PREF_QUICK, false));
  const [scan, setScan] = useState(0);              // multiplier-bar cell lit while the reels spin (1..5), 0 = none
  const [barLock, setBarLock] = useState(0);        // value the bar locked onto after the last spin (1..5), 0 = none yet
  const [hist, setHist] = useState<{ k: "win" | "push" | "lose"; m: number; roll: number }[]>([]);
  const [auto, setAuto] = useState(0);              // auto spins still to play after the current one
  const [autoActive, setAutoActive] = useState(false);

  const lock = useRef(false);        // synchronous guard against rapid taps
  const pending = useRef(false);
  const alive = useRef(true);
  const timers = useRef<number[]>([]);
  const ticker = useRef<number | undefined>(undefined);
  const barTimer = useRef<number | undefined>(undefined);
  const autoOn = useRef(false);
  const autoLeft = useRef(0);
  const spinRef = useRef<() => void>(() => {});
  const reduced = useRef(typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const latest = useRef({ sound, quick, setBalance, reloadBalance, onSettled, runBet });
  latest.current = { sound, quick, setBalance, reloadBalance, onSettled, runBet };

  const strips = useMemo(() => [buildStrip(), buildStrip(), buildStrip()], [spinKey]);

  const sleep = (ms: number) => new Promise<void>((r) => { timers.current.push(window.setTimeout(r, ms)); });
  const stopTicks = () => { if (ticker.current !== undefined) { clearInterval(ticker.current); ticker.current = undefined; } };
  const stopScan = () => { if (barTimer.current !== undefined) { clearInterval(barTimer.current); barTimer.current = undefined; } };
  const startScan = () => { stopScan(); let i = 0; setScan(1); barTimer.current = window.setInterval(() => { i = (i + 1) % 5; setScan(i + 1); }, reduced.current ? 400 : 85); };
  const stopAuto = () => { autoOn.current = false; autoLeft.current = 0; setAuto(0); setAutoActive(false); };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      timers.current.forEach((t) => clearTimeout(t));
      stopTicks();
      stopScan();
      autoOn.current = false;
      if (pending.current) { latest.current.reloadBalance(); latest.current.onSettled(); }
    };
  }, []);

  // Real stake limits from the server (admin can change them).
  useEffect(() => {
    let ok = true;
    api("/games").then((list: any[]) => {
      const g = Array.isArray(list) ? list.find((x) => x.id === "multi-hot-5") : null;
      if (ok && g && Number(g.minBet) > 0 && Number(g.maxBet) >= Number(g.minBet)) setLimits({ min: Number(g.minBet), max: Number(g.maxBet) });
    }).catch(() => {});
    return () => { ok = false; };
  }, []);

  const lo = limits.min;
  const hi = limits.max;
  const bal = balance === null ? null : Number(balance);
  const clamp = (v: number) => Math.min(hi, Math.max(lo, round2(v)));
  const maxStake = bal !== null ? Math.min(hi, Math.max(lo, Math.floor(bal))) : hi;

  useEffect(() => { // keep the stake inside the allowed range once the limits are known
    if (!Number.isFinite(amount) || amount < lo || amount > hi) onSelectStake(clamp(Number.isFinite(amount) ? amount : lo));
  }, [lo, hi]);

  const insufficient = bal !== null && bal < amount;
  const outOfRange = !(amount >= lo && amount <= hi);
  const locked = phase !== "idle" || disabled || busy;

  const setStake = (v: number) => { if (!locked) { setMsg(null); onSelectStake(clamp(v)); } };
  const commitDraft = () => {
    if (draft === null) return;
    const n = Number(draft.replace(",", "."));
    if (Number.isFinite(n) && n > 0) setStake(n);
    setDraft(null);
  };
  const toggleSound = () => { const v = !sound; setSound(v); writePref(PREF_SOUND, v); if (v) beep(660, 0.08, "triangle", 0.05); };
  const toggleQuick = () => { if (phase !== "idle") return; const v = !quick; setQuick(v); writePref(PREF_QUICK, v); };

  async function spin() {
    if (lock.current) return;                      // rapid taps: ignored
    if (outOfRange) { stopAuto(); setMsg(`${s.outOfRange} ${fmt(lo)}–${fmt(hi)}`); return; }
    if (insufficient) { stopAuto(); setMsg(s.insufficient); return; }
    lock.current = true;
    pending.current = true;
    const a = amount;
    const before = bal;
    setMsg(null); setResult(null); setRevealed(false); setPhase("spinning");
    setSpinKey((k) => k + 1);
    setReels(["spin", "spin", "spin"]);
    setBarLock(0); startScan();
    if (latest.current.sound) { SFX.start(); stopTicks(); ticker.current = window.setInterval(SFX.tick, 110); }
    if (before !== null) latest.current.setBalance(round2(before - a)); // bet leaves the balance immediately

    const t0 = performance.now();
    let res: any;
    try { res = await latest.current.runBet("/games/multi-hot-5", { amount: a }); } catch { res = undefined; }
    if (!alive.current) return;

    const good = res && Array.isArray(res.grid) && Array.isArray(res.grid[0]);
    const minSpin = reduced.current ? 200 : latest.current.quick ? 380 : 900;
    const spent = performance.now() - t0;
    if (spent < minSpin) await sleep(minSpin - spent);   // always show a real spin, even on a fast network
    if (!alive.current) return;

    if (!good) {                                   // network error / server refused: nothing is left half-done
      stopTicks(); stopScan(); setScan(0); stopAuto();
      setReels(["still", "still", "still"]);
      setPhase("idle");
      setMsg(s.failed);
      if (latest.current.sound) SFX.error();
      latest.current.reloadBalance();              // show the real balance again
      pending.current = false;
      lock.current = false;
      return;
    }

    setPhase("stopping");
    const next = toCols(res.grid);
    const roll = clampRoll(res.multiplierRoll ?? res.hotMultiplier);
    const gap = reduced.current ? 0 : latest.current.quick ? 70 : 320;
    for (let i = 0; i < 3; i++) {                  // reels stop left to right
      if (i > 0 && gap) await sleep(gap);
      if (!alive.current) return;
      setCols((p) => p.map((c, k) => (k === i ? next[i] : c)));
      setReels((p) => p.map((m, k) => (k === i ? "drop" : m)));
      if (latest.current.sound) SFX.stop();
    }
    if (!reduced.current) await sleep(latest.current.quick ? 120 : 260);
    if (!alive.current) return;
    stopTicks();
    stopScan(); setScan(0); setBarLock(roll);       // the bar locks onto the server's roll once the reels have stopped
    if (latest.current.sound) SFX.lock();

    const r: Result = {
      roundId: String(res.roundId ?? ""),
      bet: Number(res.bet ?? a),
      payout: Number(res.payout ?? 0),
      multiplier: Number(res.multiplier ?? 0),
      status: String(res.status ?? "lost"),
      lines: (Array.isArray(res.lines) ? res.lines : []).map((l: any) => ({
        lineIndex: Number(l.lineIndex), cells: (l.cells ?? []).map(Number), symbol: sym(l.symbol), payoutMultiplier: Number(l.payoutMultiplier ?? 0),
      })),
      multiHot: Boolean(res.multiHot),
      roll,
      paytable: res.paytable,
      proof: res.proof,
      deduplicated: Boolean(res.deduplicated),
      balance: Number(res.balance),
    };
    setResult(r);
    setRevealed(true);
    setPhase("idle");
    if (Number.isFinite(r.balance)) latest.current.setBalance(r.balance); // the server's number is the truth
    latest.current.onSettled();
    if (latest.current.sound) {
      if (r.status === "won") { SFX.win(r.multiplier >= 10); if (r.multiHot) SFX.boost(r.roll); }
      else if (r.status === "push") SFX.push(); else SFX.lose();
    }
    setHist((h) => [{ k: (r.status === "won" ? "win" : r.status === "push" ? "push" : "lose") as "win" | "push" | "lose", m: r.multiplier, roll: r.roll }, ...h].slice(0, 12));
    pending.current = false;
    lock.current = false;
    // auto-spin: keeps going only while everything is fine; stops on a big win, a low balance or when switched off
    if (autoOn.current) {
      if (r.multiplier >= 10 || (Number.isFinite(r.balance) && r.balance < r.bet) || autoLeft.current <= 0) stopAuto();
      else {
        autoLeft.current -= 1; setAuto(autoLeft.current);
        timers.current.push(window.setTimeout(() => { if (alive.current && autoOn.current) spinRef.current(); }, reduced.current ? 300 : 900));
      }
    }
  }
  spinRef.current = spin;
  const toggleAuto = () => {
    if (autoOn.current) { stopAuto(); return; }
    if (locked || insufficient || outOfRange || !(amount > 0)) return;
    autoOn.current = true; autoLeft.current = 9; setAuto(9); setAutoActive(true);
    spin();
  };

  const showWin = revealed && !!result && result.lines.length > 0;
  const winCells = new Set<number>(showWin ? result!.lines.flatMap((l) => l.cells) : []);
  const kind = !result ? "" : result.status === "won" ? "win" : result.status === "push" ? "push" : "lose";
  const net = result ? round2(result.payout - result.bet) : 0;
  const capped = !!result && result.payout < round2(result.bet * result.multiplier) - 0.001;

  return (
    <div className={quick ? "mh5x-quick" : undefined}>
      <Sprite />
      <div className="mh5x-cab">
        <div className="mh5x-marquee" aria-hidden="true"><span>★</span> MULTI HOT 5 <span>★</span></div>
        {hist.length > 0 && (
          <div className="mh5x-hist" role="list" aria-label={s.recent}>
            {hist.map((h, i) => (
              <span key={i} role="listitem" className={"mh5x-pill " + h.k}>
                {h.k === "lose" ? "—" : h.k === "push" ? "=" : "×" + round2(h.m)}{h.roll > 1 && h.k !== "lose" ? <i>{h.roll}x</i> : null}
              </span>
            ))}
          </div>
        )}
      <div className="mh5x-board">
        <div className={"mh5x-reels" + (showWin ? " has-win" : "")} role="group" aria-label={s.reels} aria-busy={phase !== "idle"}>
          {[0, 1, 2].map((c) => (
            <div className="mh5x-reel" key={c}>
              {reels[c] === "spin" ? (
                <div className="mh5x-strip spin">
                  {strips[c].map((sy, i) => <div className="mh5x-cell" key={i}><Icon s={sy} /></div>)}
                </div>
              ) : (
                <div className={"mh5x-strip" + (reels[c] === "drop" ? " drop" : "")}>
                  {[0, 1, 2].map((r) => (
                    <div className={"mh5x-cell" + (winCells.has(r * 3 + c) ? " win" : "")} key={r}><Icon s={cols[c][r]} /></div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {showWin && (
            <svg className="mh5x-lines" viewBox="0 0 3 3" preserveAspectRatio="none" aria-hidden="true">
              {result!.lines.map((l) => (
                <polyline key={l.lineIndex} points={l.cells.map((n) => `${(n % 3) + 0.5},${Math.floor(n / 3) + 0.5}`).join(" ")} />
              ))}
            </svg>
          )}
        </div>
      </div>
        <div className="mh5x-lines5" role="list" aria-label={s.lines.join(", ")}>
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={i} role="listitem" className={"mh5x-ln" + (showWin && result!.lines.some((l) => l.lineIndex === i) ? " hit" : "")} title={s.lines[i]}>{s.line} {i + 1}</span>
          ))}
        </div>
        <div className="mh5x-mbar" role="group" aria-label={s.barLabel}>
          {[1, 2, 3, 4, 5].map((m) => (
            <div key={m} className={"mh5x-mcell" + (scan === m ? " on" : "") + (barLock === m ? " lock" : "") + (barLock === m && showWin && m > 1 ? " boost" : "")}>{m}x</div>
          ))}
        </div>
      </div>

      {result && revealed && (
        <div className={"mh5x-result " + kind} role="status" aria-live="polite">
          <div className="mh5x-result-top">
            <span className="mh5x-result-big tabular">
              {kind === "win" ? `${s.youWon} ${fmt(result.payout)}` : kind === "push" ? s.push : s.noWin}
            </span>
            <span className="muted tabular">
              {s.bet} {fmt(result.bet)}
              {kind === "win" ? ` · ${s.net} +${fmt(net)}` : kind === "lose" ? ` · ${s.net} −${fmt(result.bet)}` : ""}
            </span>
          </div>
          {result.lines.length > 0 && (
            <div className="mh5x-result-lines">
              {result.lines.map((l) => (
                <div className="mh5x-result-line" key={l.lineIndex}>
                  <Icon s={l.symbol} />
                  <span>{s.lines[l.lineIndex] ?? `#${l.lineIndex + 1}`}</span>
                  <b className="tabular">×{l.payoutMultiplier}</b>
                </div>
              ))}
            </div>
          )}
          <div className="row-wrap" style={{ marginTop: 8 }}>
            {result.multiHot && <StatusBadge label={`${result.roll}x ${s.boost}`} tone="gold" />}
          </div>
          {capped && <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}>{s.maxWin}</p>}
          {result.deduplicated && <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}>{s.recovered}</p>}
          <details style={{ marginTop: 6 }}>
            <summary className="muted" style={{ fontSize: 12 }}>{s.details}</summary>
            <div style={{ fontSize: 11, marginTop: 4, wordBreak: "break-all" }}>
              <div><b>ID:</b> {result.roundId}</div>
              {result.proof?.seedHash && <div><b>{s.seedHash}:</b> {result.proof.seedHash}</div>}
              {result.proof?.seed && <div><b>{s.seed}:</b> {result.proof.seed}</div>}
              {result.proof?.hmac && <div><b>{s.hmac}:</b> {result.proof.hmac}</div>}
            </div>
          </details>
        </div>
      )}

      {msg && <StatusNotice tone="coral" message={msg} />}

      <div className="mh5x-tools">
        <button type="button" className="btn small ghost" aria-pressed={quick} disabled={phase !== "idle"} onClick={toggleQuick}>⚡ {s.quick}</button>
        <button type="button" className="btn small ghost" aria-pressed={sound} onClick={toggleSound}>{sound ? "🔊" : "🔇"} {sound ? s.soundOn : s.soundOff}</button>
        <button type="button" className="btn small ghost" aria-pressed={autoActive} disabled={!autoActive && (locked || insufficient || outOfRange || !(amount > 0))} onClick={toggleAuto}>↻ {autoActive ? `${s.autoStop} (${auto})` : s.auto}</button>
      </div>
      {autoActive && <p className="muted" style={{ margin: "0 0 6px", fontSize: 11, textAlign: "center" }}>{s.autoNote}</p>}

      <div className="mh5x-stake">
        <button type="button" className="btn small ghost" disabled={locked} onClick={() => setStake(lo)}>{s.min}</button>
        <button type="button" className="btn small ghost" disabled={locked} onClick={() => setStake(Math.round(amount / 2))} aria-label="Half stake">÷2</button>
        <input
          className="input tabular mh5x-stake-input"
          inputMode="decimal"
          aria-label={s.stake}
          disabled={locked}
          value={draft ?? String(amount)}
          onChange={(e) => setDraft(e.target.value.replace(/[^0-9.,]/g, ""))}
          onBlur={commitDraft}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        />
        <button type="button" className="btn small ghost" disabled={locked} onClick={() => setStake(amount * 2)} aria-label="Double stake">×2</button>
        <button type="button" className="btn small ghost" disabled={locked} onClick={() => setStake(maxStake)}>{s.max}</button>
      </div>
      <p className="muted tabular" style={{ margin: "0 0 8px", fontSize: 12, textAlign: "center" }}>
        {s.range}: {fmt(lo)}–{fmt(hi)}{bal !== null ? ` · ${s.balance}: ${fmt(bal)}` : ""}
      </p>

      {insufficient && phase === "idle" && (
        <StatusNotice
          tone="gold"
          message={s.insufficient}
          action={<button type="button" className="btn small cyan block" onClick={onRequestCoins}>{s.requestCoins}</button>}
        />
      )}

      <button type="button" className="btn block mh5x-spin" disabled={locked || insufficient || outOfRange || !(amount > 0) || autoActive} onClick={spin}>
        {phase === "idle" ? s.spin : s.spinning}
      </button>

      <details style={{ marginTop: 10 }}>
        <summary className="muted" style={{ fontSize: 12 }}>{s.paytable}</summary>
        <p className="muted" style={{ fontSize: 12, margin: "6px 0" }}>{s.rules}</p>
        {result?.paytable && (
          <div className="mh5x-result-lines">
            {SYMBOLS.slice().sort((x, y) => (result.paytable![y] ?? 0) - (result.paytable![x] ?? 0)).map((sy) => (
              <div className="mh5x-result-line" key={sy}><Icon s={sy} /><span style={{ textTransform: "capitalize" }}>{sy === "seven" ? "777" : sy}</span><b className="tabular">×{result.paytable![sy]}</b></div>
            ))}
          </div>
        )}
      </details>
    </div>
  );
}
