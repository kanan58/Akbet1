"use client";
import { useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";

const TEXT = {
  en: { play: "Spin Wheel" },
  am: { play: "መንኮራኩሩን አሽከርክር" },
};

const COLORS = ["#5a1f1f", "#243a6b", "#5a4a12", "#164f2e", "#1d4e89", "#7c2d12", "#b45309"];
const DEFAULT_SEGMENTS = [0, 0.5, 1, 2, 3, 5, 10];

export default function WheelGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [spins, setSpins] = useState(0);
  const lastRoundRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastOut?.game === "wheel" && lastOut.roundId && lastOut.roundId !== lastRoundRef.current) {
      lastRoundRef.current = lastOut.roundId;
      setSpins((n) => n + 1);
    }
  }, [lastOut]);

  const segments: number[] = lastOut?.game === "wheel" && Array.isArray(lastOut.segments) ? lastOut.segments : DEFAULT_SEGMENTS;
  const hitIndex = lastOut?.game === "wheel" && typeof lastOut.segment === "number" ? lastOut.segment : 0;
  const slice = 360 / segments.length;
  const rot = spins > 0 ? -(hitIndex * slice + slice / 2) + spins * 720 : 0;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "center", margin: "8px 0 12px" }}>
        <svg viewBox="0 0 160 160" style={{ width: 156, height: 156 }} role="img" aria-label="Prize wheel">
          <g className="wheel-spin" style={{ transformOrigin: "80px 80px", transform: `rotate(${rot}deg)` }}>
            {segments.map((m, i) => {
              const a0 = ((i * slice - 90) * Math.PI) / 180;
              const a1 = (((i + 1) * slice - 90) * Math.PI) / 180;
              const x0 = 80 + 70 * Math.cos(a0), y0 = 80 + 70 * Math.sin(a0);
              const x1 = 80 + 70 * Math.cos(a1), y1 = 80 + 70 * Math.sin(a1);
              const mid = ((i + 0.5) * slice - 90) * (Math.PI / 180);
              const tx = 80 + 46 * Math.cos(mid), ty = 80 + 46 * Math.sin(mid);
              return (
                <g key={i}>
                  <path d={`M80,80 L${x0},${y0} A70,70 0 0,1 ${x1},${y1} Z`} fill={COLORS[i % COLORS.length]} stroke="var(--bg)" strokeWidth="1.5" />
                  <text x={tx} y={ty + 4} textAnchor="middle" fill="#fff" fontSize="10" fontWeight="700">{m}x</text>
                </g>
              );
            })}
          </g>
          <polygon points="74,4 86,4 80,17" fill="var(--gold)" />
        </svg>
      </div>
      <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={() => runBet("/games/wheel", { amount })}>
        {s.play}
      </button>
    </div>
  );
}
