"use client";
import type { GameProps } from "./types";
import { AmountPresets, StatusBadge, StatusNotice } from "../../ui";

type SymbolId = "lemon" | "cherry" | "blueberry" | "grapes" | "orange" | "bar";

const DEFAULT_GRID: SymbolId[][] = [
  ["cherry", "bar", "lemon"],
  ["orange", "grapes", "blueberry"],
  ["lemon", "cherry", "orange"],
];

const STAKES = [10, 25, 50, 100];

const TEXT = {
  en: {
    spin: "SPIN",
    spinning: "SPINNING...",
    multiHot: "MULTI HOT",
    lines: "5 LINES",
    stake: "Stake",
    requestCoins: "Request Coins from Agent",
    insufficient: "Insufficient balance for this stake. Request coins from an agent to spin.",
    wonLines: "winning line(s)",
    boostActive: "5x MULTI HOT ACTIVE",
    paytable: "3-of-a-kind paylines (rows + diagonals). Lemon line = 1.00x Push.",
  },
  am: {
    spin: "አሽከርክር",
    spinning: "በማሽከርከር ላይ...",
    multiHot: "መልቲ ሆት",
    lines: "5 መስመሮች",
    stake: "ውርርድ",
    requestCoins: "ከወኪል ሳንቲም ጠይቅ",
    insufficient: "ለዚህ ውርርድ በቂ ሳንቲም የለዎትም። ለመጫወት ከወኪል ሳንቲም ይጠይቁ።",
    wonLines: "የአሸናፊ መስመር(ሮች)",
    boostActive: "5x መልቲ ሆት ነቅቷል",
    paytable: "3 ተመሳሳይ ምልክቶች በመስመር (ረድፍ + ሰያፍ)። ሎሚ = 1.00x እኩል።",
  },
};

function SymbolIcon({ sym }: { sym: SymbolId }) {
  switch (sym) {
    case "lemon":
      return (
        <svg viewBox="0 0 48 48" width="42" height="42" aria-label="Lemon">
          <ellipse cx="24" cy="26" rx="15" ry="12" fill="#facc15" stroke="#ca8a04" strokeWidth="2" />
          <ellipse cx="19" cy="22" rx="4" ry="2.2" fill="#fef08a" opacity="0.85" />
          <path d="M26 14c3-5 9-5 11-2-3 4-7 4-11 2z" fill="#22c55e" />
        </svg>
      );
    case "cherry":
      return (
        <svg viewBox="0 0 48 48" width="42" height="42" aria-label="Cherry">
          <path d="M18 28c1-9 6-15 11-18M31 30c-1-8-1-14-2-20" fill="none" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="17" cy="31" r="8" fill="#ef4444" stroke="#991b1b" strokeWidth="1.8" />
          <circle cx="31" cy="32" r="8" fill="#dc2626" stroke="#991b1b" strokeWidth="1.8" />
          <circle cx="14.5" cy="28.5" r="2" fill="#fca5a5" />
          <circle cx="28.5" cy="29.5" r="2" fill="#fca5a5" />
        </svg>
      );
    case "blueberry":
      return (
        <svg viewBox="0 0 48 48" width="42" height="42" aria-label="Blueberry">
          <circle cx="20" cy="28" r="9.5" fill="#3b82f6" stroke="#1d4ed8" strokeWidth="1.8" />
          <circle cx="30" cy="24" r="8.5" fill="#2563eb" stroke="#1e40af" strokeWidth="1.8" />
          <circle cx="17" cy="24.5" r="2.2" fill="#93c5fd" />
          <path d="M27 15l2 3 3-1-2 3" fill="none" stroke="#1e3a8a" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "orange":
      return (
        <svg viewBox="0 0 48 48" width="42" height="42" aria-label="Orange">
          <circle cx="24" cy="26" r="13.5" fill="#f97316" stroke="#c2410c" strokeWidth="2" />
          <circle cx="19.5" cy="21" r="3.2" fill="#fdba74" opacity="0.85" />
          <path d="M24 12c2-4 7-4 9-1-2 3-6 3-9 1z" fill="#22c55e" />
        </svg>
      );
    case "grapes":
      return (
        <svg viewBox="0 0 48 48" width="42" height="42" aria-label="Grapes">
          <path d="M24 9v6" stroke="#22c55e" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="19" cy="20" r="5" fill="#9333ea" />
          <circle cx="29" cy="20" r="5" fill="#a855f7" />
          <circle cx="15" cy="27" r="5" fill="#7e22ce" />
          <circle cx="24" cy="27" r="5" fill="#a855f7" />
          <circle cx="33" cy="27" r="5" fill="#9333ea" />
          <circle cx="20" cy="34" r="5" fill="#9333ea" />
          <circle cx="28" cy="34" r="5" fill="#7e22ce" />
        </svg>
      );
    case "bar":
    default:
      return (
        <svg viewBox="0 0 48 48" width="44" height="44" aria-label="BAR">
          <rect x="4" y="13" width="40" height="22" rx="6" fill="#1e293b" stroke="#f5b301" strokeWidth="2.2" />
          <text x="24" y="29" textAnchor="middle" fill="#f5b301" fontSize="13" fontWeight="900" letterSpacing="1">BAR</text>
        </svg>
      );
  }
}

export interface MultiHotProps extends GameProps {
  balance: string | null;
  onSelectStake: (v: number) => void;
  onRequestCoins: () => void;
}

export default function MultiHot5Game({
  amount, busy, disabled, lang, lastOut, runBet, balance, onSelectStake, onRequestCoins,
}: MultiHotProps) {
  const s = TEXT[lang];
  const isThis = lastOut?.game === "multi-hot-5";
  const grid: SymbolId[][] = isThis && Array.isArray(lastOut.grid) ? lastOut.grid : DEFAULT_GRID;
  const flat = grid.flat();
  const winLines: Array<{ lineIndex: number; cells: number[]; symbol: SymbolId; payoutMultiplier: number }> =
    isThis && Array.isArray(lastOut.lines) ? lastOut.lines : [];
  const winCellSet = new Set<number>(winLines.flatMap((ln) => ln.cells));
  const hotActive = isThis && Boolean(lastOut.multiHot);
  const insufficient = balance !== null && Number(balance) < amount;

  return (
    <div>
      <div className="mh5-board">
        <div className="mh5-grid" role="grid" aria-label="Multi Hot 5 reels">
          {flat.map((sym, idx) => (
            <div
              key={idx}
              role="gridcell"
              className={"mh5-cell" + (winCellSet.has(idx) ? " win" : "") + (busy ? " spinning" : "")}
            >
              <SymbolIcon sym={sym} />
            </div>
          ))}
        </div>

        <div className={"mh5-hot" + (hotActive ? " on" : "")} aria-label="5x Multi Hot multiplier">
          <div className="mh5-hot-num">5x</div>
          <div className="mh5-hot-txt">{s.multiHot}</div>
          <span className="muted" style={{ fontSize: 10, marginTop: 8 }}>{s.lines}</span>
          {hotActive && <div style={{ marginTop: 6 }}><StatusBadge label="5x!" tone="gold" /></div>}
        </div>
      </div>

      {isThis && (winLines.length > 0 || hotActive) && (
        <div className="inline-panel" style={{ marginBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="muted">
            <b style={{ color: "var(--accent-gold)" }}>{winLines.length}</b> {s.wonLines}
          </span>
          {hotActive && <StatusBadge label={s.boostActive} tone="emerald" />}
        </div>
      )}

      <AmountPresets presets={STAKES} value={amount} onSelect={onSelectStake} disabled={busy} />

      {insufficient && (
        <StatusNotice
          tone="gold"
          message={s.insufficient}
          action={
            <button type="button" className="btn small cyan block" onClick={onRequestCoins}>
              {s.requestCoins}
            </button>
          }
        />
      )}

      <button
        type="button"
        className="btn block"
        disabled={disabled || busy || !(amount > 0) || insufficient}
        onClick={() => runBet("/games/multi-hot-5", { amount })}
      >
        {busy ? s.spinning : s.spin}
      </button>

      <p className="muted" style={{ margin: "10px 0 0", fontSize: 12, textAlign: "center" }}>{s.paytable}</p>
    </div>
  );
}
