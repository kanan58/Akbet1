// Inline SVG art and particle bursts for Mines. Drawn once in a hidden <svg> and referenced with <use>, so there are no
// image requests and no per-tile gradient copies.
import type { CSSProperties } from "react";

function star(cx: number, cy: number, ro: number, ri: number, n: number): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * i) / n - Math.PI / 2, r = i % 2 === 0 ? ro : ri;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`);
  }
  return pts.join(" ");
}
const SPARK = star(0, 0, 6.5, 2.7, 8);
const SPARK_CORE = star(0, 0, 3.2, 1.4, 8);

/** Put once inside the game root. */
export function Defs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="mxGemA" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#d4ffec" /><stop offset="1" stopColor="#3df5a8" /></linearGradient>
        <linearGradient id="mxGemB" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2ee59d" /><stop offset="1" stopColor="#0d9a63" /></linearGradient>
        <linearGradient id="mxGemC" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#12c487" /><stop offset="1" stopColor="#06603b" /></linearGradient>
        <radialGradient id="mxGlow"><stop offset="0" stopColor="#5dffc0" stopOpacity=".55" /><stop offset="1" stopColor="#5dffc0" stopOpacity="0" /></radialGradient>
        <radialGradient id="mxBomb" cx=".35" cy=".3" r=".85"><stop offset="0" stopColor="#6a7384" /><stop offset=".45" stopColor="#1e2330" /><stop offset="1" stopColor="#06080e" /></radialGradient>
        <linearGradient id="mxCap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c3cad8" /><stop offset="1" stopColor="#5d6577" /></linearGradient>
        <symbol id="mx-gem" viewBox="0 0 48 48">
          <circle cx="24" cy="25" r="22" fill="url(#mxGlow)" />
          <path d="M4 20 14 8h20l10 12-20 22z" fill="url(#mxGemB)" />
          <path d="M4 20 14 8l4 12z" fill="url(#mxGemA)" />
          <path d="M14 8h20l-4 12H18z" fill="url(#mxGemA)" fillOpacity=".92" />
          <path d="M34 8l10 12H30z" fill="url(#mxGemB)" />
          <path d="M4 20h14l6 22z" fill="url(#mxGemB)" />
          <path d="M18 20h12l-6 22z" fill="url(#mxGemA)" fillOpacity=".7" />
          <path d="M30 20h14L24 42z" fill="url(#mxGemC)" />
          <path d="M4 20 14 8h20l10 12-20 22zM4 20h40M18 20 14 8M30 20 34 8M18 20l6 22 6-22" fill="none" stroke="#ffe27a" strokeWidth="1.2" strokeLinejoin="round" strokeOpacity=".9" />
          <path d="M16 10.5h6l-3 5z" fill="#fff" fillOpacity=".75" />
        </symbol>
        <symbol id="mx-bomb" viewBox="0 0 48 48">
          <circle cx="22" cy="28" r="15" fill="url(#mxBomb)" />
          <ellipse cx="16.5" cy="21.5" rx="5.5" ry="3.2" transform="rotate(-35 16.5 21.5)" fill="#fff" fillOpacity=".5" />
          <path d="M27 12.5l6 4-3.2 5.2-7.4-3.4z" fill="url(#mxCap)" stroke="#2a2f3c" strokeWidth="1" strokeLinejoin="round" />
          <path d="M31 14.5c4.5-3.5 7.5-2 9.5-6.5" fill="none" stroke="#c89a55" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M31 14.5c4.5-3.5 7.5-2 9.5-6.5" fill="none" stroke="#7a5524" strokeWidth="1" strokeDasharray="2 2.2" strokeLinecap="round" />
        </symbol>
        <symbol id="mx-skull" viewBox="0 0 48 48">
          <circle cx="22" cy="27" r="6.2" fill="#eef1f8" />
          <rect x="18.8" y="31" width="6.4" height="4.6" rx="1.2" fill="#eef1f8" />
          <circle cx="19.6" cy="27.4" r="1.8" fill="#0b0e16" />
          <circle cx="24.4" cy="27.4" r="1.8" fill="#0b0e16" />
          <path d="M22 29.6 21 31.4h2z" fill="#0b0e16" />
          <path d="M21 33.2v2.4M23 33.2v2.4" stroke="#0b0e16" strokeWidth=".6" />
        </symbol>
      </defs>
    </svg>
  );
}

export function Icon({ id }: { id: "gem" | "bomb" }) {
  return <svg className="mx-ic" viewBox="0 0 48 48" aria-hidden="true"><use href={`#mx-${id}`} /></svg>;
}

export function GemArt() {
  return <svg className="mx-art" viewBox="0 0 48 48" aria-hidden="true"><use href="#mx-gem" /></svg>;
}

/** Glossy cartoon bomb with a sizzling gold spark; `skull` adds the skull badge on the bomb that was hit. */
export function BombArt({ skull }: { skull?: boolean }) {
  return (
    <svg className="mx-art" viewBox="0 0 48 48" aria-hidden="true">
      <use href="#mx-bomb" />
      {skull && <use href="#mx-skull" />}
      <g transform="translate(40.5 8)">
        <g className="mx-spark">
          <polygon points={SPARK} fill="#ffc933" />
          <polygon points={SPARK_CORE} fill="#fffbe0" />
        </g>
      </g>
    </svg>
  );
}

const GEM_VECS: [number, number][] = [[-24, -6], [-17, -20], [-5, -27], [9, -25], [21, -15], [25, 0], [-22, 10], [14, -32]];
const BOMB_VECS: [number, number][] = [[-30, -10], [-22, -26], [-8, -34], [10, -32], [26, -22], [32, -4], [-28, 12], [28, 12], [-14, 24], [0, -38], [16, 22], [-34, 0]];

/** Sparkle burst for a gem, fire + smoke burst for a bomb. Plain CSS animation, restarted by changing the React key. */
export function Burst({ kind }: { kind: "gem" | "bomb" }) {
  if (kind === "gem") {
    return (
      <span className="mx-fx" aria-hidden="true">
        {GEM_VECS.map(([dx, dy], i) => <i key={i} className="mx-p s" style={{ "--dx": `${dx}px`, "--dy": `${dy}px`, "--pd": `${120 + i * 18}ms` } as CSSProperties} />)}
      </span>
    );
  }
  return (
    <span className="mx-fx" aria-hidden="true">
      {BOMB_VECS.map(([dx, dy], i) => <i key={i} className={"mx-p " + (i % 3 === 2 ? "k" : "f")} style={{ "--dx": `${dx}px`, "--dy": `${dy}px`, "--pd": `${260 + i * 12}ms` } as CSSProperties} />)}
    </span>
  );
}

/** 1250 -> 1.3K, 5400000 -> 5.4M. Used for the "clear the board" multiplier, which gets huge with a medium mine count. */
export function fmtBig(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(Number(n.toFixed(2)));
}
