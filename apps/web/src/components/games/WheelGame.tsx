"use client";
import { useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import "./wheel.css";

const TEXT = {
  en: { play: "Spin Wheel", spin: "SPIN", landed: "Landed on", aria: "Prize wheel" },
  am: { play: "መንኮራኩሩን አሽከርክር", spin: "አሽከርክር", landed: "የደረሰው", aria: "የሽልማት መንኮራኩር" },
};

const DEFAULT_SEGMENTS = [0, 0.5, 1, 2, 3, 5, 10];

// Jewel tones on dark felt, keyed by multiplier so a slice keeps its colour if the server order changes.
const SLICE_FILL: Record<string, string> = {
  "0": "#17151a",
  "0.5": "#6e1b24",
  "1": "#14513a",
  "2": "#1d3766",
  "3": "#4b2a68",
  "5": "#8a4a14",
  "10": "#8a1f3d",
};
const FALLBACK_FILL = ["#17151a", "#6e1b24", "#14513a", "#1d3766", "#4b2a68", "#8a4a14", "#8a1f3d"];

const C = 120;        // centre of the 240x240 viewBox
const R_SLICE = 96;   // slice disc radius
const R_LABEL = 71;   // label distance from centre
const STUDS = 16;     // brass studs on the wooden bowl

const SPIN_MS = 3400; // keep in sync with wheel.css

const pt = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};

export default function WheelGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [spins, setSpins] = useState(0);
  const [landed, setLanded] = useState<number | null>(null);
  const lastRoundRef = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const segments: number[] = lastOut?.game === "wheel" && Array.isArray(lastOut.segments) ? lastOut.segments : DEFAULT_SEGMENTS;
  const hitIndex = lastOut?.game === "wheel" && typeof lastOut.segment === "number" ? lastOut.segment : 0;
  const slice = 360 / segments.length;

  useEffect(() => {
    if (lastOut?.game === "wheel" && lastOut.roundId && lastOut.roundId !== lastRoundRef.current) {
      lastRoundRef.current = lastOut.roundId;
      setSpins((n) => n + 1);
      setLanded(null);
      if (timer.current) clearTimeout(timer.current);
      const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const m = Array.isArray(lastOut.segments) ? lastOut.segments[lastOut.segment] : undefined;
      timer.current = setTimeout(() => setLanded(typeof m === "number" ? m : null), reduced ? 60 : SPIN_MS + 100);
    }
  }, [lastOut]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  // Exact landing: bring the centre of the winning slice under the pointer. +720 per spin keeps it turning forward.
  const rot = spins > 0 ? -(hitIndex * slice + slice / 2) + spins * 720 : 0;

  return (
    <div>
      <div className="wheel-wrap">
        <svg viewBox="0 0 240 240" className="wheel-svg" role="img" aria-label={s.aria}>
          <defs>
            <radialGradient id="wg-wood" cx="50%" cy="40%" r="75%">
              <stop offset="0" stopColor="#5a3820" />
              <stop offset="0.6" stopColor="#3a2214" />
              <stop offset="1" stopColor="#1e110a" />
            </radialGradient>
            <linearGradient id="wg-brass" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f4dc8e" />
              <stop offset="0.45" stopColor="#c9a24b" />
              <stop offset="1" stopColor="#7d5f1e" />
            </linearGradient>
            <radialGradient id="wg-hub" cx="40%" cy="35%" r="80%">
              <stop offset="0" stopColor="#f4dc8e" />
              <stop offset="1" stopColor="#8a6a22" />
            </radialGradient>
          </defs>

          {/* static frame: wooden bowl, brass rim, studs */}
          <circle cx={C} cy={C} r="117" fill="url(#wg-wood)" stroke="#120a06" strokeWidth="2" />
          {Array.from({ length: STUDS }, (_, i) => {
            const [x, y] = pt(110.5, (360 / STUDS) * i);
            return <circle key={i} cx={x} cy={y} r="2.4" fill="url(#wg-brass)" stroke="#4a3610" strokeWidth="0.5" />;
          })}
          <circle cx={C} cy={C} r="102" fill="none" stroke="url(#wg-brass)" strokeWidth="5" />
          <circle cx={C} cy={C} r="99" fill="#0d0b0e" />

          {/* spinning disc */}
          <g className="wheel-rot" style={{ transform: `rotate(${rot}deg)` }}>
            {segments.map((m, i) => {
              const [x0, y0] = pt(R_SLICE, i * slice);
              const [x1, y1] = pt(R_SLICE, (i + 1) * slice);
              const mid = (i + 0.5) * slice;
              const [lx, ly] = pt(R_LABEL, mid);
              const fill = SLICE_FILL[String(m)] ?? FALLBACK_FILL[i % FALLBACK_FILL.length];
              return (
                <g key={i}>
                  <path d={`M${C},${C} L${x0},${y0} A${R_SLICE},${R_SLICE} 0 0,1 ${x1},${y1} Z`} fill={fill} stroke="url(#wg-brass)" strokeWidth="1.4" strokeLinejoin="round" />
                  <text
                    x={lx}
                    y={ly}
                    transform={`rotate(${mid} ${lx} ${ly})`}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#f6e3a1"
                    stroke="#0d0b0e"
                    strokeWidth="2.2"
                    paintOrder="stroke"
                    fontSize="15"
                    fontWeight="800"
                  >
                    {m}x
                  </text>
                </g>
              );
            })}
          </g>

          {/* static hub styled as a casino chip: shows the result once the wheel stops */}
          <circle cx={C} cy={C} r="25" fill="url(#wg-hub)" stroke="#4a3610" strokeWidth="1" />
          <circle cx={C} cy={C} r="19" fill="#8c1a2b" />
          <circle cx={C} cy={C} r="19" fill="none" stroke="#f6e3a1" strokeWidth="3" strokeDasharray="7 5.2" opacity="0.9" />
          <circle cx={C} cy={C} r="13.5" fill="#5e0f1c" stroke="#f6e3a1" strokeWidth="0.8" />
          <text x={C} y={C} textAnchor="middle" dominantBaseline="central" fill="#f6e3a1" fontSize={landed !== null ? 12 : 8} fontWeight="800">
            {landed !== null ? `${landed}x` : s.spin}
          </text>

          {/* brass pointer */}
          <polygon points="111,2 129,2 120,24" fill="url(#wg-brass)" stroke="#3a2a0c" strokeWidth="1.2" strokeLinejoin="round" />
          <circle cx={C} cy="9" r="2" fill="#3a2a0c" />
        </svg>
      </div>

      <div className="wheel-sr" role="status" aria-live="polite">
        {landed !== null ? `${s.landed} ${landed}x` : ""}
      </div>

      <button className="btn block" disabled={disabled || busy || !(amount > 0)} onClick={() => runBet("/games/wheel", { amount })}>
        {s.play}
      </button>
    </div>
  );
}
