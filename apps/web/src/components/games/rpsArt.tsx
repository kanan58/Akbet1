// Inline SVG art for Rock Paper Scissors: cartoon glove hands (one set of shapes, reused as cards, duel hands and the LED emblem),
// the multiplier ring and the spark burst. No images, no fonts, no network.
import type { CSSProperties, RefObject } from "react";
import { type Pick, type Result, SEGMENTS, SEG_DEG, segmentType } from "./rpsLogic";

/** Put once inside the game root. Symbols have no fill / stroke of their own: the .rpx-hand and .rpx-led classes set them. */
export function Defs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="rpxDisc" cx=".5" cy=".4" r=".75"><stop offset="0" stopColor="#2a1760" /><stop offset="1" stopColor="#07041a" /></radialGradient>
        <linearGradient id="rpxGold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff1a8" /><stop offset=".5" stopColor="#ffc933" /><stop offset="1" stopColor="#b8770a" /></linearGradient>
        <symbol id="rpx-rock" viewBox="0 0 64 64">
          <path d="M14 40V30a5.25 6 0 0 1 10.5 0 5.25 6 0 0 1 10.5 0 5.25 6 0 0 1 10.5 0 5.25 6 0 0 1 10.5 0V42c0 10-8 16-16 16H30c-10 0-16-6-16-18z" />
          <path d="M24.5 31v10M35 31v10M45.5 31v10M17 45c7 5 17 6 26 2" fill="none" />
        </symbol>
        <symbol id="rpx-paper" viewBox="0 0 64 64">
          <path d="M14 58C10 52 10 44 12 38V26a4.5 4.5 0 0 1 9 0V16a4.5 4.5 0 0 1 9 0V10a4.5 4.5 0 0 1 9 0V16a4.5 4.5 0 0 1 9 0V32l4-3a4.2 4.2 0 0 1 6.5 5L50 46C48 54 44 58 40 58z" />
          <path d="M21 26V37M30 16V37M39 16V37M48 34l-4 8" fill="none" />
        </symbol>
        <symbol id="rpx-scissors" viewBox="0 0 64 64">
          <path d="M14 42L12 14A4.5 4.5 0 0 1 21 13L28 36H30L39 12A4.5 4.5 0 0 1 48 14L44 36L52 38A4.5 4.5 0 0 1 56 42V46C56 54 50 58 42 58H28C20 58 14 54 14 46Z" />
          <path d="M44 40v8M50 41v8M18 47c6 4 16 4 24 0M29 37v6" fill="none" />
        </symbol>
      </defs>
    </svg>
  );
}

/** A glove hand. `kind` "led" draws the same shape as dotted red LED bulbs. */
export function Hand({ pick, kind = "glove", className = "" }: { pick: Pick; kind?: "glove" | "led"; className?: string }) {
  return (
    <svg className={(kind === "led" ? "rpx-led " : "rpx-hand ") + className} viewBox="0 0 64 64" aria-hidden="true">
      <use href={`#rpx-${pick}`} />
    </svg>
  );
}

const polar = (r: number, deg: number): [number, number] => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [100 + r * Math.cos(a), 100 + r * Math.sin(a)];
};
const f1 = (n: number) => n.toFixed(2);
function segPath(i: number): string {
  const a0 = i * SEG_DEG + 0.5, a1 = (i + 1) * SEG_DEG - 0.5;
  const [x0, y0] = polar(96, a0), [x1, y1] = polar(96, a1), [x2, y2] = polar(66, a1), [x3, y3] = polar(66, a0);
  return `M${f1(x0)} ${f1(y0)}A96 96 0 0 1 ${f1(x1)} ${f1(y1)}L${f1(x2)} ${f1(y2)}A66 66 0 0 0 ${f1(x3)} ${f1(y3)}Z`;
}
const SEG_FILL: Record<Result, [string, string]> = { win: ["#12c46f", "#0c9a57"], tie: ["#f5b718", "#d69a06"], loss: ["#e0143c", "#b00f2e"] };
const SEGS = Array.from({ length: SEGMENTS }, (_, i) => {
  const type = segmentType(i);
  const mid = i * SEG_DEG + SEG_DEG / 2;
  const [lx, ly] = polar(81, mid);
  return { i, type, d: segPath(i), fill: SEG_FILL[type][Math.floor(i / 3) % 2]!, lx: f1(lx), ly: f1(ly), mid };
});

/** Multiplier ring with the LED hand in the middle. The ring group rotates (driven from outside through `ringRef`); the pointer and the bulbs stay put. */
export function Ring({ ringRef, hand, winText, tieText, lossText, locked }: {
  ringRef: RefObject<SVGGElement | null>; hand: Pick; winText: string; tieText: string; lossText: string; locked: Result | null;
}) {
  const label: Record<Result, string> = { win: winText, tie: tieText, loss: lossText };
  return (
    <svg className={"rpx-ringsvg" + (locked ? " lock-" + locked : "")} viewBox="0 -8 200 208" role="img" aria-hidden="true">
      <circle cx="100" cy="100" r="99" fill="#12062e" />
      <g ref={ringRef} transform="rotate(0 100 100)">
        {SEGS.map((s) => (
          <g key={s.i}>
            <path d={s.d} fill={s.fill} stroke="#0a0620" strokeWidth="1" />
            <text x={s.lx} y={s.ly} transform={`rotate(${s.mid} ${s.lx} ${s.ly})`} textAnchor="middle" dominantBaseline="central" className="rpx-seglabel">{label[s.type]}</text>
          </g>
        ))}
      </g>
      <circle className="rpx-bulbs" cx="100" cy="100" r="98.5" fill="none" stroke="#ffe27a" strokeWidth="3.2" strokeDasharray="0.1 8.1" strokeLinecap="round" />
      <circle cx="100" cy="100" r="65.5" fill="none" stroke="url(#rpxGold)" strokeWidth="2.5" />
      <circle cx="100" cy="100" r="63" fill="url(#rpxDisc)" />
      <use className="rpx-led big" href={`#rpx-${hand}`} x="42" y="42" width="116" height="116" />
      <path d="M90 -6h20l-10 19z" fill="url(#rpxGold)" stroke="#5a3500" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

const VECS: [number, number][] = [[-34, -18], [-26, -34], [-8, -42], [12, -40], [30, -30], [38, -8], [-38, 8], [34, 14], [-20, 24], [20, 28], [0, -48], [-42, -2]];
const KIND_CLASS: Record<Result, string> = { win: "w", tie: "t", loss: "l" };
/** Sparks that fly out of the emblem when the hand locks. Restarted by changing the React key. */
export function Burst({ kind, few }: { kind: Result; few?: boolean }) {
  const list = few ? VECS.slice(0, 6) : VECS;
  return (
    <span className="rpx-fx" aria-hidden="true">
      {list.map(([dx, dy], i) => (
        <i key={i} className={"rpx-p " + KIND_CLASS[kind] + (i % 3 === 0 ? " s" : "")} style={{ "--dx": `${dx}px`, "--dy": `${dy}px`, "--pd": `${i * 14}ms` } as CSSProperties} />
      ))}
    </span>
  );
}
