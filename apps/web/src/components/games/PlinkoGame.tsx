"use client";
import type { GameProps } from "./types";

const TEXT = {
  en: { play: "Drop Ball" },
  am: { play: "ኳሱን ልቀቅ" },
};

const DEFAULT_SLOTS = [8.5, 2.5, 1.3, 0.85, 0.5, 0.34, 0.5, 0.85, 1.3, 2.5, 8.5];

export default function PlinkoGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const slots: number[] = lastOut?.game === "plinko" && Array.isArray(lastOut.slots) ? lastOut.slots : DEFAULT_SLOTS;
  const hitSlot = lastOut?.game === "plinko" && typeof lastOut.slot === "number" ? lastOut.slot : -1;
  const path: number[] = lastOut?.game === "plinko" && Array.isArray(lastOut.path) ? lastOut.path : [];

  const points: string[] = [];
  if (path.length === 10) {
    let pos = 0;
    points.push("140,12");
    for (let r = 0; r < 10; r++) {
      pos += path[r];
      const y = 24 + r * 14;
      const x = 140 + (pos - (r + 1) / 2) * 20;
      points.push(`${x},${y}`);
    }
  }

  return (
    <div>
      <svg viewBox="0 0 280 185" style={{ width: "100%", maxWidth: 320, height: "auto", display: "block", margin: "0 auto 10px" }} role="img" aria-label="Plinko board">
        {Array.from({ length: 10 }, (_, r) =>
          Array.from({ length: r + 2 }, (__, c) => {
            const cx = 140 + (c - (r + 1) / 2) * 20;
            const cy = 22 + r * 14;
            return <circle key={`${r}-${c}`} cx={cx} cy={cy} r="2.2" fill="var(--muted)" />;
          })
        )}
        {points.length > 0 && (
          <polyline fill="none" stroke="var(--gold)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" points={points.join(" ")} />
        )}
        {slots.map((val, idx) => {
          const x = 140 + (idx - 5) * 23 - 10;
          const active = idx === hitSlot;
          return (
            <g key={idx}>
              <rect x={x} y="162" width="20" height="18" rx="4" fill={active ? "var(--gold)" : "var(--bg)"} stroke="var(--line)" />
              <text x={x + 10} y="174" textAnchor="middle" fontSize="8" fontWeight="700" fill={active ? "#111" : "var(--text)"}>{val}x</text>
            </g>
          );
        })}
      </svg>
      <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={() => runBet("/games/plinko", { amount })}>
        {s.play}
      </button>
    </div>
  );
}
