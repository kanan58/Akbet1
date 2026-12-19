"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameProps } from "./types";
import { api } from "../../lib/firebase";
import { fmt } from "../../ui";
import { SfxToggle, useSfx } from "./sfx";
import * as fsfx from "./foxySfx";
import "./batch1.css";
import "./foxyhot20.css";

// Foxy Hot 20: 5 reels x 3 rows, 20 fixed paylines, the fox is WILD.
// The SERVER draws the 15 cells, evaluates the 20 lines and settles the payout (POST /games/foxy-hot-20, same wallet / idempotency key /
// HMAC proof as every instant game). This screen only animates what the server returned and never calculates a payout of its own.
type Sym = "wild" | "seven" | "bell" | "melon" | "grapes" | "plum" | "orange" | "lemon" | "cherry";
const SYMS: Sym[] = ["wild", "seven", "bell", "melon", "grapes", "plum", "orange", "lemon", "cherry"];
const DEFAULT_GRID: Sym[][] = [ // grid[row][reel]
  ["cherry", "bell", "lemon", "plum", "orange"],
  ["melon", "wild", "seven", "grapes", "cherry"],
  ["lemon", "plum", "cherry", "bell", "melon"],
];
// Same 20 paylines as the server (row on reels 1-5). Only used to draw the paytable; wins always come from the server.
const LINES: number[][] = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 0, 0], [2, 2, 1, 2, 2], [1, 2, 2, 2, 1], [1, 0, 0, 0, 1], [1, 2, 1, 0, 1],
  [1, 0, 1, 2, 1], [0, 1, 1, 1, 0], [2, 1, 1, 1, 2], [0, 1, 0, 1, 0], [2, 1, 2, 1, 2],
  [1, 1, 0, 1, 1], [1, 1, 2, 1, 1], [0, 0, 2, 0, 0], [2, 2, 0, 2, 2], [0, 2, 2, 2, 0],
];
const LINE_COLORS = ["#fde047", "#34d399", "#60a5fa", "#f472b6", "#fb923c", "#a78bfa", "#22d3ee", "#f87171"];
const colorOf = (i: number) => LINE_COLORS[i % LINE_COLORS.length];
const LINE_COUNT = 20;

type Win = { lineIndex: number; rows: number[]; symbol: Sym; count: number; wilds: number; lineMultiplier: number };
type Result = {
  roundId: string; bet: number; payout: number; multiplier: number; status: string; lines: Win[]; wildWin: boolean;
  paytable?: Record<string, number[]>; proof?: any; deduplicated: boolean; balance: number;
};
type ReelMode = "still" | "spin" | "drop";

const TEXT = {
  en: {
    title: "Foxy Hot 20", spin: "SPIN", spinning: "SPINNING...", stake: "Stake", lines20: "20 LINES", lineBet: "Per line",
    half: "½", double: "2x", max: "Max", auto: "AUTO x10", autoStop: "STOP AUTO", turbo: "TURBO", reels: "Foxy Hot 20 reels",
    insufficient: "Your balance is lower than this stake. Lower the stake or request coins from an agent.", requestCoins: "Request Coins from Agent",
    outOfRange: "Stake must be between", failed: "The spin did not go through. If your balance changed, check History. Tap SPIN to try again.",
    won: "YOU WON", returned: "Returned", noWin: "No win this spin", bet: "Bet", net: "Net", breakdown: "Winning lines", line: "Line",
    wildWord: "WILD", inRow: "in a row", recovered: "Your earlier spin was recovered – you were not charged twice.", maxWin: "Maximum win per bet applied.",
    paytable: "Paytable & 20 paylines", payHint: "Pays for 3 / 4 / 5 in a row, as a multiple of your stake, left to right from reel 1. The fox is WILD: it replaces every symbol and also pays by itself.",
    symbol: "Symbol", recent: "Recent spins", proof: "Round proof", roundId: "Round", seedHash: "Seed hash", seed: "Seed", hmac: "HMAC",
    autoNote: "Auto plays up to 10 spins and stops on a big win (10x or more), an error or a low balance.", tapLine: "Tap a line to show it on the reels.",
  },
  am: {
    title: "ፎክሲ ሆት 20", spin: "አሽከርክር", spinning: "በማሽከርከር ላይ...", stake: "ውርርድ", lines20: "20 መስመሮች", lineBet: "በመስመር",
    half: "½", double: "2x", max: "ከፍተኛ", auto: "ራስ-ሰር x10", autoStop: "ራስ-ሰር አቁም", turbo: "ፈጣን", reels: "የፎክሲ ሆት 20 ሪሎች",
    insufficient: "ቀሪ ሂሳብዎ ከዚህ ውርርድ ያነሰ ነው። ውርርዱን ይቀንሱ ወይም ከወኪል ሳንቲም ይጠይቁ።", requestCoins: "ከወኪል ሳንቲም ጠይቅ",
    outOfRange: "ውርርድ በዚህ ክልል ውስጥ መሆን አለበት", failed: "ማሽከርከሩ አልተሳካም። ቀሪ ሂሳብዎ ከተቀየረ ታሪክን ይመልከቱ። እንደገና ለመሞከር አሽከርክርን ይጫኑ።",
    won: "አሸንፈዋል", returned: "ተመላሽ", noWin: "በዚህ ጊዜ አላሸነፉም", bet: "ውርርድ", net: "ትርፍ", breakdown: "አሸናፊ መስመሮች", line: "መስመር",
    wildWord: "ዋይልድ", inRow: "በተከታታይ", recovered: "ቀዳሚው ማሽከርከርዎ ተመልሷል – ሁለት ጊዜ አልተከፈለብዎትም።", maxWin: "ከፍተኛው የአሸናፊነት ገደብ ተተግብሯል።",
    paytable: "የክፍያ ሰንጠረዥ እና 20 መስመሮች", payHint: "ለ3 / 4 / 5 ተከታታይ ምልክቶች ክፍያ (ከውርርድዎ ብዛት)፣ ከመጀመሪያው ሪል ከግራ ወደ ቀኝ። ቀበሮው ዋይልድ ነው፤ ሁሉንም ምልክት ይተካል እና በራሱም ይከፍላል።",
    symbol: "ምልክት", recent: "የቅርብ ጊዜ ማሽከርከሮች", proof: "የዙር ማረጋገጫ", roundId: "ዙር", seedHash: "Seed hash", seed: "Seed", hmac: "HMAC",
    autoNote: "ራስ-ሰር እስከ 10 ጊዜ ያሽከረክራል፤ ትልቅ ድል (10x ወይም ከዚያ በላይ)፣ ስህተት ወይም ዝቅተኛ ሂሳብ ሲኖር ይቆማል።", tapLine: "መስመሩን በሪሎቹ ላይ ለማሳየት ይንኩት።",
  },
};

const PREF_TURBO = "akbet.foxy.turbo";
const readPref = (k: string, def: boolean) => { try { const v = localStorage.getItem(k); return v === null ? def : v === "1"; } catch { return def; } };
const writePref = (k: string, v: boolean) => { try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* ignore */ } };
const round2 = (n: number) => Math.round(n * 100) / 100;
const floor2 = (n: number) => Math.floor(n * 100 + 1e-9) / 100;
const sym = (x: unknown): Sym => (SYMS.includes(x as Sym) ? (x as Sym) : "cherry");
const toCols = (grid: unknown[][]): Sym[][] => Array.from({ length: 5 }, (_, c) => Array.from({ length: 3 }, (_, r) => sym(grid?.[r]?.[c])));
const buildStrip = (): Sym[] => {
  const a = [...SYMS];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return [...a, ...a]; // two identical halves: the CSS loop scrolls exactly half = seamless
};

function Sprite() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
      <defs>
        <symbol id="fx-wild" viewBox="0 0 48 48">
          <path d="M8 19 L10 3 L21 10.5 Z" fill="#f97316" stroke="#9a3412" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M40 19 L38 3 L27 10.5 Z" fill="#f97316" stroke="#9a3412" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M11.4 12.5 L11.8 7 L16.2 10.2 Z" fill="#431407" />
          <path d="M36.6 12.5 L36.2 7 L31.8 10.2 Z" fill="#431407" />
          <path d="M7 20 C7 12 14 9 24 9 C34 9 41 12 41 20 C41 28 34 36 24 38 C14 36 7 28 7 20 Z" fill="#fb923c" stroke="#9a3412" strokeWidth="1.8" />
          <path d="M13 24 C16 22 20 24 24 24 C28 24 32 22 35 24 C34 31 29 37 24 38 C19 37 14 31 13 24 Z" fill="#fff7ed" />
          <ellipse cx="17" cy="19" rx="2.3" ry="3" fill="#1c1917" />
          <ellipse cx="31" cy="19" rx="2.3" ry="3" fill="#1c1917" />
          <circle cx="17.8" cy="17.9" r="0.9" fill="#fff" />
          <circle cx="31.8" cy="17.9" r="0.9" fill="#fff" />
          <ellipse cx="24" cy="29.3" rx="2.7" ry="2" fill="#1c1917" />
          <path d="M24 31.2 V33 M24 33 C22.2 35 20.2 34.6 19.6 33.6 M24 33 C25.8 35 27.8 34.6 28.4 33.6" fill="none" stroke="#1c1917" strokeWidth="1" strokeLinecap="round" />
          <rect x="4.5" y="38" width="39" height="9.5" rx="3" fill="#dc2626" stroke="#fde047" strokeWidth="1.4" />
          <text x="24" y="45.3" textAnchor="middle" fontSize="8.2" fontWeight="900" fill="#fde047" fontFamily="system-ui,Arial,sans-serif">WILD</text>
        </symbol>
        <symbol id="fx-seven" viewBox="0 0 48 48">
          <path d="M9 8 H39 L39 14 L22 41 H14 L29 16 H9 Z" fill="#ef4444" stroke="#7f1d1d" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M12 11 H34" stroke="#fca5a5" strokeWidth="2" strokeLinecap="round" opacity="0.8" />
        </symbol>
        <symbol id="fx-bell" viewBox="0 0 48 48">
          <path d="M24 6c-1.7 0-3 1.3-3 3-5 1.4-8 5.6-8 11v7l-4 5h30l-4-5v-7c0-5.4-3-9.6-8-11 0-1.7-1.3-3-3-3z" fill="#facc15" stroke="#a16207" strokeWidth="2" strokeLinejoin="round" />
          <path d="M18 18c1-3 3-5 6-5.5" fill="none" stroke="#fef08a" strokeWidth="2" strokeLinecap="round" />
          <circle cx="24" cy="39" r="3.6" fill="#ca8a04" stroke="#a16207" strokeWidth="1.5" />
        </symbol>
        <symbol id="fx-melon" viewBox="0 0 48 48">
          <path d="M4 16 A20 20 0 0 0 44 16 Z" fill="#ef4444" stroke="#166534" strokeWidth="3" strokeLinejoin="round" />
          <path d="M6 17.5 A18 18 0 0 0 42 17.5" fill="none" stroke="#bbf7d0" strokeWidth="1.6" />
          <ellipse cx="16" cy="24" rx="1.6" ry="2.4" fill="#1c1917" transform="rotate(-15 16 24)" />
          <ellipse cx="24" cy="28" rx="1.6" ry="2.4" fill="#1c1917" />
          <ellipse cx="32" cy="24" rx="1.6" ry="2.4" fill="#1c1917" transform="rotate(15 32 24)" />
          <ellipse cx="20" cy="21" rx="1.4" ry="2" fill="#1c1917" />
          <ellipse cx="28" cy="21" rx="1.4" ry="2" fill="#1c1917" />
        </symbol>
        <symbol id="fx-grapes" viewBox="0 0 48 48">
          <path d="M24 12 C24 8 27 6 31 6" fill="none" stroke="#166534" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M28 8 c3-3 8-2 9 1-3 3-7 3-9-1z" fill="#22c55e" />
          <g fill="#7e22ce" stroke="#3b0764" strokeWidth="1.4">
            <circle cx="16.5" cy="19" r="5.4" /><circle cx="24" cy="19" r="5.4" /><circle cx="31.5" cy="19" r="5.4" />
            <circle cx="20" cy="27" r="5.4" /><circle cx="28" cy="27" r="5.4" />
            <circle cx="24" cy="35" r="5.4" />
          </g>
          <g fill="#d8b4fe" opacity="0.85"><circle cx="14.8" cy="17.2" r="1.5" /><circle cx="22.3" cy="17.2" r="1.5" /><circle cx="29.8" cy="17.2" r="1.5" /><circle cx="18.3" cy="25.2" r="1.5" /><circle cx="26.3" cy="25.2" r="1.5" /><circle cx="22.3" cy="33.2" r="1.5" /></g>
        </symbol>
        <symbol id="fx-plum" viewBox="0 0 48 48">
          <path d="M24 13c0-3 2-5 5-6" fill="none" stroke="#166534" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M27 9c3-3 8-2 9 1-3 3-7 3-9-1z" fill="#22c55e" />
          <circle cx="24" cy="28" r="14" fill="#9d2a8f" stroke="#5b1456" strokeWidth="2" />
          <path d="M24 15c-1 6-1 17 0 26" fill="none" stroke="#6b1b64" strokeWidth="1.4" opacity="0.6" />
          <ellipse cx="18.5" cy="23" rx="3.2" ry="5" fill="#d98ad0" opacity="0.7" transform="rotate(-20 18.5 23)" />
        </symbol>
        <symbol id="fx-orange" viewBox="0 0 48 48">
          <circle cx="24" cy="27" r="15" fill="#fb923c" stroke="#c2410c" strokeWidth="2" />
          <path d="M23 12c0-3 2-5 5-5 0 3-2 5-5 5z" fill="#22c55e" stroke="#166534" strokeWidth="1.2" />
          <ellipse cx="18" cy="21" rx="4" ry="2.6" fill="#fed7aa" opacity="0.8" transform="rotate(-30 18 21)" />
          <g fill="#c2410c" opacity="0.5"><circle cx="26" cy="26" r="0.9" /><circle cx="31" cy="31" r="0.9" /><circle cx="20" cy="33" r="0.9" /><circle cx="29" cy="22" r="0.9" /><circle cx="24" cy="36" r="0.9" /></g>
        </symbol>
        <symbol id="fx-lemon" viewBox="0 0 48 48">
          <path d="M5 26 C9 14 39 14 43 26 C39 38 9 38 5 26 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="2" strokeLinejoin="round" />
          <circle cx="5.5" cy="26" r="2" fill="#ca8a04" /><circle cx="42.5" cy="26" r="2" fill="#ca8a04" />
          <ellipse cx="19" cy="22" rx="5" ry="2.2" fill="#fef08a" opacity="0.85" />
          <path d="M27 14c3-5 9-5 11-2-3 4-7 4-11 2z" fill="#22c55e" />
        </symbol>
        <symbol id="fx-cherry" viewBox="0 0 48 48">
          <path d="M17 30c1-9 6-15 12-19M31 31c-1-8-1-14-2-20" fill="none" stroke="#166534" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M29 11c3-4 8-4 10-1-3 3-7 3-10 1z" fill="#22c55e" />
          <circle cx="17" cy="32" r="8" fill="#ef4444" stroke="#991b1b" strokeWidth="1.8" />
          <circle cx="31" cy="33" r="8" fill="#dc2626" stroke="#991b1b" strokeWidth="1.8" />
          <circle cx="14.5" cy="29.5" r="2" fill="#fca5a5" /><circle cx="28.5" cy="30.5" r="2" fill="#fca5a5" />
        </symbol>
      </defs>
    </svg>
  );
}
const Icon = ({ s, cls }: { s: Sym; cls: string }) => (
  <svg viewBox="0 0 48 48" className={cls} role="img" aria-label={s}><use href={`#fx-${s}`} /></svg>
);

export interface FoxyProps extends GameProps {
  balance: string | null;
  onSelectStake: (v: number) => void;
  onRequestCoins: () => void;
  setBalance: (b: number) => void;   // show a balance in the page header
  reloadBalance: () => void;         // re-read the real balance from the server
  onSettled: () => void;             // refresh history after the reels stop
}

export default function FoxyHot20Game(props: FoxyProps) {
  const { amount, busy, disabled, lang, runBet, balance, onSelectStake, onRequestCoins, setBalance, reloadBalance, onSettled } = props;
  const s = TEXT[lang] ?? TEXT.en;
  const { muted, toggle } = useSfx();

  const [limits, setLimits] = useState({ min: 10, max: 200 });
  const [phase, setPhase] = useState<"idle" | "spinning" | "stopping">("idle");
  const [cols, setCols] = useState<Sym[][]>(() => toCols(DEFAULT_GRID));
  const [mode, setMode] = useState<ReelMode[]>(["still", "still", "still", "still", "still"]);
  const [spinKey, setSpinKey] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [turbo, setTurbo] = useState(() => readPref(PREF_TURBO, false));
  const [auto, setAuto] = useState(false);
  const [hist, setHist] = useState<{ win: boolean; m: number }[]>([]);
  const [logoFailed, setLogoFailed] = useState(false);
  const [pt, setPt] = useState<Record<string, number[]> | null>(null);

  const lock = useRef(false);        // synchronous guard against rapid taps
  const pending = useRef(false);
  const alive = useRef(true);
  const timers = useRef<number[]>([]);
  const ticker = useRef<number | undefined>(undefined);
  const autoOn = useRef(false);
  const autoLeft = useRef(0);
  const spinRef = useRef<() => void>(() => {});
  const reduced = useRef(typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const latest = useRef({ muted, turbo, setBalance, reloadBalance, onSettled, runBet });
  latest.current = { muted, turbo, setBalance, reloadBalance, onSettled, runBet };

  const strips = useMemo(() => Array.from({ length: 5 }, buildStrip), [spinKey]);

  const sleep = (ms: number) => new Promise<void>((r) => { timers.current.push(window.setTimeout(r, ms)); });
  const stopTicks = () => { if (ticker.current !== undefined) { clearInterval(ticker.current); ticker.current = undefined; } };
  const stopAuto = () => { autoOn.current = false; autoLeft.current = 0; setAuto(false); };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      timers.current.forEach((t) => clearTimeout(t));
      stopTicks();
      autoOn.current = false;
      if (pending.current) { latest.current.reloadBalance(); latest.current.onSettled(); }
    };
  }, []);

  // Real stake limits from the server (the admin can change them), and the live paytable.
  useEffect(() => {
    let ok = true;
    api("/games").then((list: any[]) => {
      const g = Array.isArray(list) ? list.find((x) => x.id === "foxy-hot-20") : null;
      if (ok && g && Number(g.minBet) > 0 && Number(g.maxBet) >= Number(g.minBet)) setLimits({ min: Number(g.minBet), max: Number(g.maxBet) });
    }).catch(() => {});
    api("/games/foxy-hot-20/paytable").then((d: any) => { if (ok && d && d.paytable) setPt(d.paytable); }).catch(() => {});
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
  const toggleTurbo = () => { if (phase !== "idle") return; const v = !turbo; setTurbo(v); writePref(PREF_TURBO, v); };

  async function spin() {
    if (lock.current) return;                      // rapid taps: ignored
    if (outOfRange) { stopAuto(); setMsg(`${s.outOfRange} ${fmt(lo)}–${fmt(hi)}`); return; }
    if (insufficient) { stopAuto(); setMsg(s.insufficient); return; }
    fsfx.unlockAudio();
    lock.current = true;
    pending.current = true;
    const a = amount;
    const before = bal;
    setMsg(null); setResult(null); setRevealed(false); setFocus(null); setPhase("spinning");
    setSpinKey((k) => k + 1);
    setMode(["spin", "spin", "spin", "spin", "spin"]);
    if (!latest.current.muted) { stopTicks(); ticker.current = window.setInterval(fsfx.tick, 95); }
    if (before !== null) latest.current.setBalance(round2(before - a)); // the stake leaves the balance immediately

    const t0 = performance.now();
    let res: any;
    try { res = await latest.current.runBet("/games/foxy-hot-20", { amount: a }); } catch { res = undefined; }
    if (!alive.current) return;

    const good = res && Array.isArray(res.grid) && res.grid.length === 3 && Array.isArray(res.grid[0]) && res.grid[0].length === 5;
    const minSpin = reduced.current ? 200 : latest.current.turbo ? 380 : 1000;
    const spent = performance.now() - t0;
    if (spent < minSpin) await sleep(minSpin - spent);   // always show a real spin, even on a fast network
    if (!alive.current) return;

    if (!good) {                                   // network error / server refused: nothing is left half-done
      stopTicks(); stopAuto();
      setMode(["still", "still", "still", "still", "still"]);
      setPhase("idle");
      setMsg(s.failed);
      if (!latest.current.muted) fsfx.error();
      latest.current.reloadBalance();              // show the real balance again
      pending.current = false;
      lock.current = false;
      return;
    }

    setPhase("stopping");
    const next = toCols(res.grid);
    const gap = reduced.current ? 0 : latest.current.turbo ? 60 : 230;
    for (let i = 0; i < 5; i++) {                  // reels stop left to right
      if (i > 0 && gap) await sleep(gap);
      if (!alive.current) return;
      setCols((p) => p.map((c, k) => (k === i ? next[i] : c)));
      setMode((p) => p.map((m, k) => (k === i ? "drop" : m)));
      if (!latest.current.muted) fsfx.stop(i);
    }
    if (!reduced.current) await sleep(latest.current.turbo ? 100 : 240);
    if (!alive.current) return;
    stopTicks();

    const r: Result = {
      roundId: String(res.roundId ?? ""),
      bet: Number(res.bet ?? a),
      payout: Number(res.payout ?? 0),
      multiplier: Number(res.multiplier ?? 0),
      status: String(res.status ?? "lost"),
      lines: (Array.isArray(res.lines) ? res.lines : []).map((l: any) => ({
        lineIndex: Number(l.lineIndex), rows: (l.rows ?? []).map(Number), symbol: sym(l.symbol), count: Number(l.count ?? 3),
        wilds: Number(l.wilds ?? 0), lineMultiplier: Number(l.lineMultiplier ?? 0),
      })),
      wildWin: Boolean(res.wildWin),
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
    const gain = r.payout > r.bet;
    if (!latest.current.muted) {
      if (r.wildWin && r.payout > 0) fsfx.wild();
      if (gain) { if (r.multiplier >= 10) fsfx.big(); else fsfx.line(r.lines.length); }
      else if (r.payout > 0) fsfx.soft();
    }
    setHist((h) => [{ win: gain, m: r.multiplier }, ...h].slice(0, 12));
    pending.current = false;
    lock.current = false;
    // auto-spin keeps going only while everything is fine; it stops on a big win, a low balance or when switched off
    if (autoOn.current) {
      if (r.multiplier >= 10 || (Number.isFinite(r.balance) && r.balance < r.bet) || autoLeft.current <= 0) stopAuto();
      else {
        autoLeft.current -= 1;
        timers.current.push(window.setTimeout(() => { if (autoOn.current && alive.current) spinRef.current(); }, reduced.current ? 400 : 700));
      }
    }
  }
  spinRef.current = spin;

  const toggleAuto = () => {
    if (auto) { stopAuto(); return; }
    autoOn.current = true; autoLeft.current = 9; setAuto(true);
    if (phase === "idle" && !locked) void spin();
  };

  // ---- what to draw ----
  const sorted = result ? [...result.lines].sort((a, b) => b.lineMultiplier - a.lineMultiplier) : [];
  const shown = focus === null ? sorted : sorted.filter((l) => l.lineIndex === focus);
  const mark: Record<string, "win" | "wild"> = {};
  if (revealed) {
    for (const l of shown) for (let i = 0; i < l.count; i++) {
      const key = `${i},${l.rows[i]}`;
      mark[key] = cols[i]?.[l.rows[i]] === "wild" || mark[key] === "wild" ? "wild" : "win";
    }
  }
  const lineAmt = (l: Win) => floor2(((result?.bet ?? amount) / LINE_COUNT) * l.lineMultiplier);
  const net = result ? round2(result.payout - result.bet) : 0;
  const table = result?.paytable ?? pt;

  return (
    <div className="fx">
      <Sprite />
      <div className="b1-head">
        <span className="fx-title">{s.title}</span>
        <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
      </div>

      <div className="fx-cab">
        <div className="fx-marquee">
          {logoFailed ? (
            <><b>FOXY HOT</b><i>20</i></>
          ) : (
            <img className="fx-logo" src="/images/foxy-hot-20.webp" alt="Foxy Hot 20" width={120} height={119} decoding="async" onError={() => setLogoFailed(true)} />
          )}
        </div>
        <div className="fx-reels" role="group" aria-label={s.reels}>
          {cols.map((col, r) => (
            <div className="fx-reel" key={r}>
              {mode[r] === "spin" ? (
                <div className="fx-strip" key={"s" + spinKey} style={{ animationDuration: `${0.42 + r * 0.03}s` }}>
                  {strips[r].map((sy, i) => <div className={"fx-cell" + (sy === "wild" ? " is-wild" : "")} key={i}><Icon s={sy} cls="fx-sym" /></div>)}
                </div>
              ) : (
                <div className={"fx-col" + (mode[r] === "drop" ? " drop" : "")} key={"c" + spinKey + "-" + col.join()}>
                  {col.map((sy, i) => {
                    const m = mark[`${r},${i}`];
                    return (
                      <div className={"fx-cell" + (sy === "wild" ? " is-wild" : "") + (m ? " win" : "") + (m === "wild" ? " wildwin" : "")} key={i}>
                        <Icon s={sy} cls="fx-sym" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {revealed && shown.length > 0 && (
            <svg className="fx-lines" viewBox="0 0 5 3" preserveAspectRatio="none" aria-hidden="true">
              {shown.map((l) => {
                const pts = l.rows.slice(0, l.count).map((row, i) => `${i + 0.5},${row + 0.5}`).join(" ");
                return (
                  <g key={l.lineIndex}>
                    <polyline className="under" points={pts} />
                    <polyline className="over" points={pts} stroke={colorOf(l.lineIndex)} />
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </div>

      {msg && (
        <div className="fx-msg" role="alert">
          {msg}
          {msg === s.insufficient && <div><button type="button" className="btn small cyan" onClick={onRequestCoins}>{s.requestCoins}</button></div>}
        </div>
      )}

      <div className="fx-stake">
        <div className="fx-stake-top">
          <span>{s.stake}</span>
          <b className="tabular">{fmt(amount)}</b>
          <small>{s.lineBet}: {fmt(round2(amount / LINE_COUNT))}</small>
        </div>
        <div className="fx-chips">
          <button type="button" className="chip" disabled={locked} onClick={() => setStake(amount / 2)} aria-label="Half stake">{s.half}</button>
          <button type="button" className="chip" disabled={locked} onClick={() => setStake(amount * 2)} aria-label="Double stake">{s.double}</button>
          <button type="button" className="chip max" disabled={locked} onClick={() => setStake(maxStake)}>{s.max}</button>
          <input
            className="input tabular"
            type="text"
            inputMode="decimal"
            aria-label={s.stake}
            disabled={locked}
            value={draft ?? (Number.isFinite(amount) ? String(amount) : "")}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          />
        </div>
      </div>

      <button type="button" className="fx-spin" disabled={locked} onClick={() => void spin()}>{phase === "idle" ? s.spin : s.spinning}</button>
      <div className="fx-tools">
        <button type="button" className="fx-tog" aria-pressed={auto} onClick={toggleAuto} disabled={disabled || (phase !== "idle" && !auto)}>{auto ? s.autoStop : s.auto}</button>
        <button type="button" className="fx-tog" aria-pressed={turbo} onClick={toggleTurbo} disabled={phase !== "idle"}>{s.turbo}</button>
      </div>
      {auto && <p className="fx-note">{s.autoNote}</p>}

      {revealed && result && (
        <>
          <div className={"fx-res" + (result.payout > result.bet ? " win" : "")} role="status" aria-live="polite">
            <b>{result.payout > result.bet ? `${s.won} ${fmt(result.payout)}` : result.payout > 0 ? `${s.returned} ${fmt(result.payout)}` : s.noWin}</b>
            <span>{s.bet} {fmt(result.bet)} · {s.net} <span className={"fx-net " + (net >= 0 ? "up" : "down")}>{net >= 0 ? "+" : ""}{fmt(net)}</span></span>
          </div>
          {result.deduplicated && <p className="fx-note">{s.recovered}</p>}
          {sorted.length > 0 && (
            <>
              <p className="fx-note">{s.breakdown} ({sorted.length}) · {s.tapLine}</p>
              <ul className="fx-wins">
                {sorted.map((l) => (
                  <li key={l.lineIndex}>
                    <button type="button" className="fx-win" aria-pressed={focus === l.lineIndex} onClick={() => setFocus(focus === l.lineIndex ? null : l.lineIndex)}>
                      <span className="fx-badge" style={{ background: colorOf(l.lineIndex) }}>{l.lineIndex + 1}</span>
                      <Icon s={l.symbol} cls="fx-ico" />
                      <em>{l.count} {s.inRow}{l.wilds > 0 ? ` · ${l.wilds}× ${s.wildWord}` : ""}</em>
                      <b>{fmt(lineAmt(l))}</b>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {hist.length > 0 && (
        <>
          <p className="fx-note" style={{ marginBottom: 0 }}>{s.recent}</p>
          <div className="fx-hist">{hist.map((h, i) => <span key={i} className={"fx-pill" + (h.win ? " win" : "")}>{h.m > 0 ? `${h.m.toFixed(2)}x` : "0"}</span>)}</div>
        </>
      )}

      <details className="fx-pt">
        <summary>{s.paytable}</summary>
        <p className="fx-note">{s.payHint}</p>
        <table>
          <thead><tr><th>{s.symbol}</th><th>3</th><th>4</th><th>5</th></tr></thead>
          <tbody>
            {SYMS.map((sy) => (
              <tr key={sy}>
                <td><Icon s={sy} cls="fx-ico" /></td>
                {[0, 1, 2].map((k) => <td key={k}>{table && table[sy] ? (table[sy][k] / LINE_COUNT).toFixed(2) + "x" : "—"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="fx-minis">
          {LINES.map((rows, i) => (
            <div className="fx-mini" key={i}>
              <svg viewBox="0 0 5 3" aria-hidden="true">
                <polyline points={rows.map((row, k) => `${k + 0.5},${row + 0.5}`).join(" ")} fill="none" stroke={colorOf(i)} strokeWidth="0.28" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {i + 1}
            </div>
          ))}
        </div>
      </details>

      {result?.proof && (
        <details className="fx-proof">
          <summary>{s.proof}</summary>
          <code>{s.roundId}: {result.roundId}</code>
          <code>{s.seedHash}: {String(result.proof.seedHash ?? "")}</code>
          <code>{s.seed}: {String(result.proof.seed ?? "")}</code>
          <code>{s.hmac}: {String(result.proof.hmac ?? "")}</code>
        </details>
      )}
    </div>
  );
}
