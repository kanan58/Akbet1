"use client";
import { useState } from "react";

// Road Cross logo: the supplied badge artwork (small WebP files in /public/images/roadcross, kept out of /images/games on purpose:
// test/game-assets.test.ts locks that folder to the 12 original games). If the picture cannot load, an original inline-SVG
// chicken-and-cars mark is drawn instead, so the tile is never empty.
const LOGO = "/images/roadcross/logo.webp?v=1";
const LOGO_SM = "/images/roadcross/logo-sm.webp?v=1";

function Chick({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M17 44v8M29 44v8M13 52h8M25 52h8" stroke="#ff9f1c" strokeWidth="3.4" strokeLinecap="round" fill="none" />
      <ellipse cx="22" cy="31" rx="15" ry="15" fill="#fff" stroke="#0b1424" strokeWidth="1.6" />
      <path d="M8 30c4-3 9-2 11 4-5 5-11 3-11-4z" fill="#dfe6f5" />
      <circle cx="33" cy="16" r="10" fill="#fff" stroke="#0b1424" strokeWidth="1.6" />
      <path d="M28 8c0-5 3-6 4-3 1-4 5-3 4 2z" fill="#ff4d5a" stroke="#0b1424" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M42 15l6 3-6 3z" fill="#ffb02e" stroke="#0b1424" strokeWidth="1.2" strokeLinejoin="round" />
      <circle cx="35" cy="14" r="2" fill="#0b1424" />
      <path d="M33 23c1 4 4 4 5 0z" fill="#ff4d5a" />
    </g>
  );
}

function Car({ x, y, color }: { x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="0" y="6" width="52" height="18" rx="6" fill={color} stroke="#0b1424" strokeWidth="1.6" />
      <path d="M12 6l6-8h18l7 8z" fill={color} stroke="#0b1424" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M17 5l4-5h12l5 5z" fill="#bfe3ff" />
      <circle cx="12" cy="25" r="5.5" fill="#1b2233" stroke="#0b1424" strokeWidth="1.4" />
      <circle cx="40" cy="25" r="5.5" fill="#1b2233" stroke="#0b1424" strokeWidth="1.4" />
      <rect x="47" y="11" width="5" height="4" rx="1.5" fill="#ffe9a8" />
    </g>
  );
}

function FallbackArt({ variant = "tile", size, className }: { variant?: "tile" | "mark"; size?: number; className?: string }) {
  if (variant === "mark") {
    const px = size ?? 24;
    return (
      <svg className={className} viewBox="0 0 64 64" width={px} height={px} role="img" aria-label="Road Cross">
        <defs>
          <linearGradient id="rcl-m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#43e898" /><stop offset="1" stopColor="#0b7a48" /></linearGradient>
        </defs>
        <circle cx="32" cy="32" r="30" fill="url(#rcl-m)" stroke="#ffc83d" strokeWidth="3" />
        <path d="M6 44h52" stroke="#ffffff55" strokeWidth="3" strokeDasharray="6 5" />
        <Chick x={14} y={5} s={0.95} />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 180 150" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Road Cross">
      <defs>
        <linearGradient id="rcl-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#15386b" /><stop offset="1" stopColor="#0b1424" /></linearGradient>
        <linearGradient id="rcl-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffe08a" /><stop offset="1" stopColor="#f0a912" /></linearGradient>
      </defs>
      <rect width="180" height="150" fill="url(#rcl-sky)" />
      <rect y="0" width="180" height="34" fill="#1c6b45" />
      <rect y="34" width="180" height="84" fill="#2a303c" />
      <rect y="118" width="180" height="32" fill="#1c6b45" />
      <path d="M0 76h180" stroke="#ffffff" strokeOpacity=".55" strokeWidth="3" strokeDasharray="14 10" />
      <path d="M0 34h180M0 118h180" stroke="#ffc83d" strokeOpacity=".7" strokeWidth="2" />
      <path d="M92 122c-3-10-3-20 0-30" stroke="#fff" strokeOpacity=".6" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="1 7" fill="none" />
      <Car x={112} y={42} color="#e5484d" />
      <Car x={14} y={88} color="#3e8cff" />
      <path d="M52 62h-14M56 70h-20M52 78h-12" stroke="#fff" strokeOpacity=".5" strokeWidth="2.4" strokeLinecap="round" />
      <Chick x={58} y={36} s={1.18} />
      <rect x="104" y="6" width="68" height="24" rx="12" fill="url(#rcl-gold)" stroke="#fff3c4" strokeWidth="1.6" />
      <text x="138" y="23" textAnchor="middle" fontFamily="system-ui, sans-serif" fontWeight="900" fontSize="15" fill="#3b2a00">x20</text>
    </svg>
  );
}

export default function RoadCrossLogo({ variant = "tile", size, className }: { variant?: "tile" | "mark"; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FallbackArt variant={variant} size={size} className={className} />;
  if (variant === "mark") {
    const px = size ?? 24;
    return <img className={className} src={LOGO_SM} width={px} height={px} alt="Road Cross" decoding="async" style={{ borderRadius: "50%", display: "block" }} onError={() => setFailed(true)} />;
  }
  return <img className={className} src={LOGO} width={176} height={176} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />;
}
