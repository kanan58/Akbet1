// Plinko animation: balls follow the path the SERVER chose (they never decide anything), with bounce arcs, comet trails,
// peg ripples, spring-loaded pockets, coin bursts and floating win callouts. Pure state + a small canvas renderer.
import { type Geo, binX, fmtMult, fmtShort, pegCount, pegIndex, pegX, pegY, tierOf } from "./plinkoBoard";

export interface Ball {
  id: number;
  pts: { x: number; y: number }[];  // spawn, one contact point per peg row, landing point
  hitPos: number[];                 // for contact row i: how many times the ball has gone right before it
  slot: number;
  mult: number;
  seg: number;
  u: number;
  dur: number;
  trail: { x: number; y: number }[];
}
interface Ripple { x: number; y: number; age: number; life: number; gold: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; age: number; life: number; r: number; coin: boolean; gold: boolean; rot: number }
interface Callout { x: number; y: number; age: number; life: number; text: string; level: number }

export type FxEvent =
  | { type: "hit"; row: number; rows: number }
  | { type: "land"; slot: number; mult: number; id: number };

export interface Fx {
  g: Geo;
  balls: Ball[];
  ripples: Ripple[];
  parts: Particle[];
  callouts: Callout[];
  flash: Float32Array;          // per peg
  spring: { x: number; v: number; glow: number }[];  // per pocket
  screen: number;               // jackpot screen flash
  speed: number;
  reduced: boolean;
  nextId: number;
}

const MAX_PARTS = 140;
const MAX_RIPPLES = 28;
const TRAIL = 9;

export function makeFx(g: Geo, reduced: boolean): Fx {
  return {
    g, balls: [], ripples: [], parts: [], callouts: [],
    flash: new Float32Array(pegCount(g.rows)),
    spring: Array.from({ length: g.rows + 1 }, () => ({ x: 0, v: 0, glow: 0 })),
    screen: 0, speed: 1, reduced, nextId: 1,
  };
}

/** Starts a ball along `path` (array of 0 = left / 1 = right). Returns false if the path does not fit this board. */
export function addBall(fx: Fx, path: number[], slot: number, mult: number): boolean {
  const g = fx.g;
  if (path.length !== g.rows || path.some((s) => s !== 0 && s !== 1)) return false;
  const lift = g.pr + g.br * 0.95;
  const pts: { x: number; y: number }[] = [{ x: g.cx, y: 27 }];
  const hitPos: number[] = [];
  let pos = 0;
  for (let i = 0; i < g.rows; i++) {
    hitPos.push(pos);
    pts.push({ x: pegX(g, i, pos), y: pegY(g, i) - lift });
    pos += path[i]!;
  }
  pts.push({ x: binX(g, pos), y: g.pocketTop + g.pocketH * 0.42 });
  // many balls on the board = quicker balls, so a rapid drop never piles up
  const crowd = Math.min(fx.balls.length, 6);
  const dur = 0.2 * (1 - crowd * 0.05);
  fx.balls.push({ id: fx.nextId++, pts, hitPos, slot, mult, seg: 0, u: 0, dur, trail: [] });
  return true;
}

function sparks(fx: Fx, x: number, y: number, n: number) {
  const k = fx.reduced ? Math.ceil(n / 2) : n;
  for (let i = 0; i < k && fx.parts.length < MAX_PARTS; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
    const v = 40 + Math.random() * 70;
    fx.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: 0.28 + Math.random() * 0.22, r: 1.1, coin: false, gold: Math.random() < 0.5, rot: 0 });
  }
}

function coins(fx: Fx, x: number, y: number, n: number) {
  const k = fx.reduced ? Math.ceil(n / 2) : n;
  for (let i = 0; i < k; i++) {
    if (fx.parts.length >= MAX_PARTS) fx.parts.shift();
    fx.parts.push({
      x, y, vx: (Math.random() - 0.5) * 120, vy: -(70 + Math.random() * 110), age: 0, life: 0.7 + Math.random() * 0.5,
      r: 2 + Math.random() * 1.6, coin: true, gold: true, rot: Math.random() * 6,
    });
  }
}

function hitPeg(fx: Fx, row: number, pos: number, events: FxEvent[]) {
  const g = fx.g;
  const x = pegX(g, row, pos), y = pegY(g, row);
  fx.flash[pegIndex(row, pos)] = 1;
  if (fx.ripples.length >= MAX_RIPPLES) fx.ripples.shift();
  fx.ripples.push({ x, y, age: 0, life: 0.45, gold: (row + pos) % 2 === 0 });
  sparks(fx, x, y - g.pr, 3);
  events.push({ type: "hit", row, rows: g.rows });
}

function land(fx: Fx, b: Ball, events: FxEvent[]) {
  const g = fx.g;
  const k = b.slot;
  const s = fx.spring[k];
  if (s) { s.v += 95; s.glow = 1; }
  const x = binX(g, k), y = g.pocketTop;
  const level = b.mult >= 50 ? 3 : b.mult >= 10 ? 2 : b.mult >= 1 ? 1 : 0;
  coins(fx, x, y + 4, level === 3 ? 22 : level === 2 ? 14 : level === 1 ? 8 : 3);
  fx.callouts.push({ x, y: y - 8, age: 0, life: 1.15, text: "X" + fmtMult(b.mult), level });
  if (level >= 2) fx.screen = Math.max(fx.screen, level === 3 ? 1 : 0.6);
  events.push({ type: "land", slot: k, mult: b.mult, id: b.id });
}

const easeSmooth = (u: number) => u * u * (3 - 2 * u);

export function update(fx: Fx, dtIn: number): FxEvent[] {
  const events: FxEvent[] = [];
  const g = fx.g;
  const dt = Math.min(dtIn, 0.05);

  for (let bi = fx.balls.length - 1; bi >= 0; bi--) {
    const b = fx.balls[bi]!;
    let left = dt;
    while (left > 0 && b.seg <= g.rows) {
      const dur = (b.seg === 0 ? b.dur * 1.5 : b.dur) / fx.speed;
      const need = (1 - b.u) * dur;
      if (left >= need) {
        left -= need; b.u = 0;
        if (b.seg < g.rows) hitPeg(fx, b.seg, b.hitPos[b.seg]!, events);
        b.seg++;
        if (b.seg > g.rows) break;
      } else { b.u += left / dur; left = 0; }
    }
    if (b.seg > g.rows) { land(fx, b, events); fx.balls.splice(bi, 1); continue; }
    const p0 = b.pts[b.seg]!, p1 = b.pts[b.seg + 1]!;
    const u = b.u;
    const bh = b.seg === 0 ? 0 : b.seg === g.rows ? g.dy * 0.16 : g.dy * 0.34;
    const x = p0.x + (p1.x - p0.x) * easeSmooth(u);
    const y = p0.y + (p1.y - p0.y) * u * u - 4 * bh * u * (1 - u);
    b.trail.push({ x, y });
    if (b.trail.length > (fx.reduced ? 4 : TRAIL)) b.trail.shift();
  }

  for (let i = fx.ripples.length - 1; i >= 0; i--) { const r = fx.ripples[i]!; r.age += dt; if (r.age >= r.life) fx.ripples.splice(i, 1); }
  for (let i = fx.callouts.length - 1; i >= 0; i--) { const c = fx.callouts[i]!; c.age += dt; if (c.age >= c.life) fx.callouts.splice(i, 1); }
  for (let i = fx.parts.length - 1; i >= 0; i--) {
    const p = fx.parts[i]!;
    p.age += dt;
    if (p.age >= p.life) { fx.parts.splice(i, 1); continue; }
    p.vy += (p.coin ? 420 : 260) * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 9;
  }
  for (let i = 0; i < fx.flash.length; i++) { const f = fx.flash[i]!; if (f > 0) fx.flash[i] = Math.max(0, f - dt * 4.2); }
  for (const s of fx.spring) {
    s.v += (-420 * s.x - 16 * s.v) * dt;
    s.x += s.v * dt;
    if (s.x > 8) { s.x = 8; s.v = 0; } else if (s.x < -2) { s.x = -2; s.v = 0; }
    if (Math.abs(s.x) < 0.02 && Math.abs(s.v) < 0.5) { s.x = 0; s.v = 0; }
    s.glow = Math.max(0, s.glow - dt * 2.4);
  }
  fx.screen = Math.max(0, fx.screen - dt * 1.6);
  return events;
}

export function isActive(fx: Fx): boolean {
  if (fx.balls.length || fx.ripples.length || fx.parts.length || fx.callouts.length || fx.screen > 0.01) return true;
  for (const s of fx.spring) if (s.x !== 0 || s.v !== 0 || s.glow > 0.01) return true;
  for (let i = 0; i < fx.flash.length; i++) if (fx.flash[i]! > 0.01) return true;
  return false;
}

export interface Layers {
  stat: HTMLCanvasElement;
  peg: HTMLCanvasElement;
  ball: HTMLCanvasElement;
  pockets: HTMLCanvasElement[];
}

/** cssScale = css pixels per logical unit, used to decide how many pocket labels are readable. */
export function render(ctx: CanvasRenderingContext2D, fx: Fx, L: Layers, sc: number, cssScale: number, slots: number[] | null) {
  const g = fx.g;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(L.stat, 0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(sc, 0, 0, sc, 0, 0);

  // pockets (spring-compressed) and their labels
  let font = Math.min(10.5, (g.pw - 2) / 2.7);
  let step = 1;
  if (font * cssScale < 6.8) { step = 2; font = Math.min(10.5, (g.pw * 2 - 4) / 2.7); }
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (let k = 0; k <= g.rows; k++) {
    const t = tierOf(k, g.rows);
    const s = fx.spring[k]!;
    const x = binX(g, k) - g.pw / 2;
    const y = g.pocketTop + s.x;
    ctx.drawImage(L.pockets[t]!, x, y, g.pw, g.pocketH - s.x);
    if (s.glow > 0.01) {
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = `rgba(255,255,255,${(s.glow * 0.4).toFixed(3)})`;
      ctx.fillRect(x + 1, y + 1, g.pw - 2, g.pocketH - s.x - 2);
      ctx.globalCompositeOperation = "source-over";
    }
    const m = slots && slots[k] !== undefined ? slots[k]! : null;
    if (m !== null && (step === 1 || k % 2 === 0)) {
      let txt = fmtShort(m);
      if (g.pw > 22 && txt.length <= 3) txt = "x" + txt;
      ctx.font = `800 ${font.toFixed(2)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      const cy = y + (g.pocketH - s.x) * 0.55;
      ctx.lineWidth = 2.2; ctx.strokeStyle = "rgba(10,4,30,.75)"; ctx.lineJoin = "round";
      ctx.strokeText(txt, x + g.pw / 2, cy);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(txt, x + g.pw / 2, cy);
    }
  }

  // peg flash glow
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < g.rows; i++) {
    for (let j = 0; j <= i; j++) {
      const f = fx.flash[pegIndex(i, j)]!;
      if (f <= 0.01) continue;
      const x = pegX(g, i, j), y = pegY(g, i);
      const rad = g.pr * (2 + f * 2.2);
      const gr = ctx.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(255,255,255,${(f * 0.9).toFixed(3)})`);
      gr.addColorStop(0.4, `rgba(90,225,255,${(f * 0.55).toFixed(3)})`);
      gr.addColorStop(1, "rgba(90,225,255,0)");
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalCompositeOperation = "source-over";

  // impact ripples
  for (const r of fx.ripples) {
    const t = r.age / r.life, e = 1 - (1 - t) * (1 - t);
    const col = r.gold ? "255,205,80" : "70,225,255";
    ctx.lineWidth = 1.5 * (1 - t) + 0.4;
    ctx.strokeStyle = `rgba(${col},${((1 - t) * 0.9).toFixed(3)})`;
    ctx.beginPath(); ctx.arc(r.x, r.y, g.pr + 14 * e, 0, Math.PI * 2); ctx.stroke();
    if (!fx.reduced) {
      ctx.strokeStyle = `rgba(${col},${((1 - t) * 0.45).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(r.x, r.y, g.pr + 8 * e, 0, Math.PI * 2); ctx.stroke();
    }
  }

  // comet trails + balls
  const half = L.ball.width / 2 / sc;
  for (const b of fx.balls) {
    const n = b.trail.length;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < n - 1; i++) {
      const f = (i + 1) / n, p = b.trail[i]!;
      const r = g.br * (0.25 + f * 0.7);
      ctx.fillStyle = f > 0.55 ? `rgba(255,190,60,${(f * 0.45).toFixed(3)})` : `rgba(255,70,40,${(f * 0.5).toFixed(3)})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    const head = b.trail[n - 1];
    if (head) ctx.drawImage(L.ball, head.x - half, head.y - half, half * 2, half * 2);
  }

  // sparks and coins
  for (const p of fx.parts) {
    const a = Math.max(0, 1 - p.age / p.life);
    if (p.coin) {
      const w = Math.max(0.5, Math.abs(Math.cos(p.rot))) * p.r;
      ctx.fillStyle = `rgba(255,208,70,${a.toFixed(3)})`;
      ctx.strokeStyle = `rgba(150,100,8,${a.toFixed(3)})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.ellipse(p.x, p.y, w, p.r, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    } else {
      ctx.fillStyle = p.gold ? `rgba(255,214,100,${a.toFixed(3)})` : `rgba(130,235,255,${a.toFixed(3)})`;
      ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r);
    }
  }

  // floating win callouts
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const c of fx.callouts) {
    const t = c.age / c.life;
    const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.65 : 1.25 - Math.min(0.25, (t - 0.15) * 0.6);
    const a = t > 0.65 ? 1 - (t - 0.65) / 0.35 : 1;
    const size = (c.level >= 2 ? 15 : c.level === 1 ? 11.5 : 10) * pop;
    ctx.font = `900 ${size.toFixed(1)}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    const y = c.y - t * 26;
    ctx.globalAlpha = Math.max(0, a);
    ctx.lineWidth = c.level >= 2 ? 3.2 : 2.4; ctx.lineJoin = "round";
    ctx.strokeStyle = c.level >= 2 ? "#7a0620" : "rgba(10,4,30,.85)";
    ctx.strokeText(c.text, c.x, y);
    ctx.fillStyle = c.level >= 2 ? "#ffd84a" : c.level === 1 ? "#7bf5b7" : "#b9c3dd";
    ctx.fillText(c.text, c.x, y);
    ctx.globalAlpha = 1;
  }

  // jackpot flash
  if (fx.screen > 0.01) {
    ctx.globalCompositeOperation = "lighter";
    const gr = ctx.createRadialGradient(g.cx, g.h * 0.75, 4, g.cx, g.h * 0.75, g.w * 0.8);
    gr.addColorStop(0, `rgba(255,190,70,${(fx.screen * 0.38).toFixed(3)})`);
    gr.addColorStop(1, "rgba(255,60,60,0)");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, g.w, g.h);
    ctx.globalCompositeOperation = "source-over";
  }
}
