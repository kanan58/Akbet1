// Canvas renderer for Tank: shapes, gradients and shadows only (no images).
import { N, type Cell, type Game, type Item, type Tank } from "./tankEngine";

export const TS = 32;
export const PX = N * TS;

export interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; c: string }
export interface Float { x: number; y: number; life: number; text: string }
export interface Fx { parts: Particle[]; floats: Float[]; shake: number; flash: number; freeze: number }
const POOL = 200;
export const newFx = (): Fx => ({ parts: Array.from({ length: POOL }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 1, c: "#fff" })), floats: [], shake: 0, flash: 0, freeze: 0 }); // life <= 0 = free slot

export function burst(fx: Fx, tx: number, ty: number, colors: string[], n: number, speed = 130) {
  let slot = 0;
  for (let i = 0; i < n; i++) {
    while (slot < fx.parts.length && fx.parts[slot]!.life > 0) slot++;
    const p = fx.parts[slot];
    if (!p) break; // pool is full: skip the rest instead of allocating
    const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random());
    p.max = p.life = 0.3 + Math.random() * 0.4;
    p.x = (tx + 0.5) * TS; p.y = (ty + 0.5) * TS; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v;
    p.size = 2 + Math.random() * 4; p.c = colors[i % colors.length]!;
  }
}

export function stepFx(fx: Fx, dt: number) {
  for (const p of fx.parts) if (p.life > 0) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 120 * dt; p.life -= dt; }
  for (const f of fx.floats) { f.y -= 26 * dt; f.life -= dt; }
  fx.floats = fx.floats.filter((f) => f.life > 0);
  fx.shake = Math.max(0, fx.shake - 26 * dt);
  fx.flash = Math.max(0, fx.flash - 2.4 * dt);
}

type C2D = CanvasRenderingContext2D;
function box(ctx: C2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function grad(ctx: C2D, x0: number, y0: number, x1: number, y1: number, a: string, b: string) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, a);
  g.addColorStop(1, b);
  return g;
}

function brick(ctx: C2D, x: number, y: number, cracked: boolean) {
  ctx.fillStyle = "#4a1f0e";
  ctx.fillRect(x, y, TS, TS);
  for (let row = 0; row < 4; row++) {
    const off = row % 2 ? 8 : 0;
    for (let i = -1; i < 2; i++) {
      const bx = Math.max(x, x + i * 16 + off), ex = Math.min(x + TS, x + i * 16 + off + 15);
      if (ex <= bx) continue;
      const by = y + row * 8;
      ctx.fillStyle = cracked ? "#9a4a2a" : "#c2602f";
      ctx.fillRect(bx, by, ex - bx, 7);
      ctx.fillStyle = "rgba(255,210,170,.45)";
      ctx.fillRect(bx, by, ex - bx, 1.5);
      ctx.fillStyle = "rgba(0,0,0,.28)";
      ctx.fillRect(bx, by + 5.5, ex - bx, 1.5);
    }
  }
  if (cracked) {
    ctx.strokeStyle = "#160803";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x + 5, y + 1); ctx.lineTo(x + 14, y + 11); ctx.lineTo(x + 11, y + 18); ctx.lineTo(x + 20, y + 31);
    ctx.moveTo(x + 14, y + 11); ctx.lineTo(x + 27, y + 7);
    ctx.moveTo(x + 11, y + 18); ctx.lineTo(x + 2, y + 25);
    ctx.stroke();
    ctx.fillStyle = "#0a0f18"; // a chunk is already missing
    ctx.beginPath(); ctx.moveTo(x + TS, y + 16); ctx.lineTo(x + 23, y + 21); ctx.lineTo(x + TS, y + 28); ctx.fill();
  }
}

function steel(ctx: C2D, x: number, y: number) {
  ctx.fillStyle = grad(ctx, x, y, x + TS, y + TS, "#dfe6ee", "#5d6877");
  ctx.fillRect(x, y, TS, TS);
  ctx.fillStyle = grad(ctx, x + 6, y + 6, x + 26, y + 26, "#8b96a5", "#c4ccd6");
  ctx.fillRect(x + 6, y + 6, TS - 12, TS - 12);
  ctx.fillStyle = "#333c49";
  for (const [dx, dy] of [[3, 3], [26, 3], [3, 26], [26, 26]] as const) ctx.fillRect(x + dx, y + dy, 3, 3);
}

function water(ctx: C2D, x: number, y: number, t: number) {
  ctx.fillStyle = grad(ctx, x, y, x, y + TS, "#1f6bd6", "#123f8c");
  ctx.fillRect(x, y, TS, TS);
  ctx.strokeStyle = "rgba(170,210,255,.6)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 2; i++) {
    const wy = y + 9 + i * 14, ph = t * 3 + i * 2 + x;
    ctx.beginPath();
    for (let k = 0; k <= TS; k += 4) ctx.lineTo(x + k, wy + Math.sin(k / 5 + ph) * 2.2);
    ctx.stroke();
  }
}

function forest(ctx: C2D, x: number, y: number) {
  for (const [dx, dy, r] of [[9, 9, 10], [23, 11, 9], [11, 23, 9], [23, 23, 10], [16, 16, 8]] as const) {
    const g = ctx.createRadialGradient(x + dx - 3, y + dy - 3, 1, x + dx, y + dy, r);
    g.addColorStop(0, "rgba(94,196,96,.95)");
    g.addColorStop(1, "rgba(17,84,38,.9)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x + dx, y + dy, r, 0, 7); ctx.fill();
  }
}

function eagle(ctx: C2D, x: number, y: number) {
  ctx.fillStyle = grad(ctx, x, y, x, y + TS, "#ffe9a8", "#b9811f");
  ctx.beginPath();
  const pts = [[16, 4], [21, 9], [30, 7], [27, 18], [21, 20], [24, 29], [16, 24], [8, 29], [11, 20], [5, 18], [2, 7], [11, 9]] as const;
  for (const [dx, dy] of pts) ctx.lineTo(x + dx, y + dy);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#3b2504";
  ctx.fillRect(x + 14, y + 8, 2, 2);
}

function skull(ctx: C2D, cx: number, cy: number) {
  ctx.strokeStyle = "#b9bdb2";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 11, cy + 3); ctx.lineTo(cx + 11, cy + 13);
  ctx.moveTo(cx + 11, cy + 3); ctx.lineTo(cx - 11, cy + 13);
  ctx.stroke();
  ctx.lineCap = "butt";
  ctx.fillStyle = "#eef0e6";
  ctx.beginPath(); ctx.arc(cx, cy - 3, 9, 0, 7); ctx.fill();
  ctx.fillRect(cx - 5, cy + 2, 10, 6);
  ctx.fillStyle = "#1a1005";
  ctx.beginPath(); ctx.arc(cx - 3.5, cy - 3, 2.6, 0, 7); ctx.arc(cx + 3.5, cy - 3, 2.6, 0, 7); ctx.fill();
  ctx.fillRect(cx - 1, cy + 1, 2, 3);
  ctx.fillRect(cx - 3, cy + 5, 1, 3);
  ctx.fillRect(cx + 2, cy + 5, 1, 3);
}

const PALETTE = {
  me: ["#ffe27a", "#c48a0a", "#6a4600"],
  1: ["#eef2f7", "#8c99aa", "#3f4957"],
  2: ["#7fe0b0", "#1f8f66", "#0c4a35"],
  3: ["#ff8a80", "#b3261e", "#56100c"],
} as const;

function drawTank(ctx: C2D, t: Tank, mine: boolean, time: number) {
  const [light, mid, dark] = mine ? PALETTE.me : PALETTE[t.tier];
  const heavy = !mine && t.tier === 3;
  const a = (t.d * Math.PI) / 2;
  // the light always comes from the top left, whatever way the tank faces
  const lx = -Math.cos(a) - Math.sin(a), ly = -Math.cos(a) + Math.sin(a);
  const lit = (r: number, hi: string, lo: string) => grad(ctx, lx * r, ly * r, -lx * r, -ly * r, hi, lo);
  const cx = (t.x + 0.5) * TS, cy = (t.y + 0.5) * TS;

  ctx.fillStyle = "rgba(0,0,0,.45)";
  box(ctx, cx - 12, cy - 9, 28, 26, 6);
  ctx.fill();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(a);
  const tw = heavy ? 9 : 8;
  for (const side of [-15, 15 - tw]) {
    ctx.fillStyle = "#171b22";
    box(ctx, side, -15, tw, 30, 3);
    ctx.fill();
    ctx.fillStyle = "#4b5563";
    const roll = Math.floor(t.moved * 24) % 5;
    for (let y = -13 + roll; y < 13; y += 5) ctx.fillRect(side + 1, y, tw - 2, 2);
  }
  // hull: a darker lower slab, then the bevelled deck
  ctx.fillStyle = dark;
  box(ctx, -9, -11, 18, 25, 4);
  ctx.fill();
  ctx.fillStyle = lit(11, light, mid);
  box(ctx, -9, -12, 18, 22, 4);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.35)";
  ctx.lineWidth = 1;
  box(ctx, -7.5, -10.5, 15, 19, 3);
  ctx.stroke();
  // armour plates: they fall off as hits land
  if (!mine && t.hp > 1) { ctx.fillStyle = lit(8, "#d7dde6", "#596273"); ctx.fillRect(-8, -13, 16, 4); }
  if (!mine && t.hp > 2) { ctx.fillStyle = lit(8, "#d7dde6", "#596273"); ctx.fillRect(-10, -5, 3, 14); ctx.fillRect(7, -5, 3, 14); }
  // barrel, then turret on top of its root
  ctx.fillStyle = grad(ctx, -3, 0, 3, 0, light, dark);
  if (heavy) { ctx.fillRect(-5, -20, 4, 18); ctx.fillRect(1, -20, 4, 18); }
  else { ctx.fillRect(-2.5, -20, 5, 18); ctx.fillStyle = dark; ctx.fillRect(-3.5, -20, 7, 3); }
  const turret = ctx.createRadialGradient(lx * 3, ly * 3, 1, 0, 0, 9);
  turret.addColorStop(0, light);
  turret.addColorStop(1, dark);
  ctx.fillStyle = "rgba(0,0,0,.35)";
  ctx.beginPath(); ctx.arc(1, 3, heavy ? 8.5 : 7.5, 0, 7); ctx.fill();
  ctx.fillStyle = turret;
  ctx.beginPath(); ctx.arc(0, 1, heavy ? 8.5 : 7.5, 0, 7); ctx.fill();
  // damage: cracks and soot after each hit
  const hurt = mine ? 0 : t.tier - t.hp;
  if (hurt > 0) {
    ctx.strokeStyle = "#0b0b0b";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-8, -7); ctx.lineTo(-2, -1); ctx.lineTo(-5, 4);
    if (hurt > 1) { ctx.moveTo(8, 8); ctx.lineTo(1, 3); ctx.lineTo(6, -5); ctx.moveTo(0, -12); ctx.lineTo(2, -4); }
    ctx.stroke();
    ctx.fillStyle = `rgba(0,0,0,${0.18 * hurt})`;
    box(ctx, -9, -12, 18, 22, 4);
    ctx.fill();
  }
  if (t.muzzle > 0) {
    ctx.fillStyle = "#fff7c2";
    ctx.beginPath();
    ctx.moveTo(0, -30); ctx.lineTo(3, -23); ctx.lineTo(9, -22); ctx.lineTo(3, -19); ctx.lineTo(0, -16); ctx.lineTo(-3, -19); ctx.lineTo(-9, -22); ctx.lineTo(-3, -23);
    ctx.fill();
  }
  if (t.hit > 0 && Math.floor(t.hit * 20) % 2 === 0) {
    ctx.fillStyle = "rgba(255,255,255,.8)";
    box(ctx, -15, -15, 30, 30, 5);
    ctx.fill();
  }
  ctx.restore();

  if (!mine && t.tier > 1) for (let i = 0; i < t.tier; i++) {
    ctx.fillStyle = i < t.hp ? "#fde047" : "#374151";
    ctx.fillRect(cx - t.tier * 4 + i * 8 + 1, cy - 18, 6, 3);
  }
  if (t.carrier && Math.floor(time * 6) % 2 === 0) {
    ctx.strokeStyle = "#f0abfc";
    ctx.lineWidth = 2.5;
    box(ctx, cx - 16, cy - 16, 32, 32, 8);
    ctx.stroke();
  }
}

export const ICONS: Record<Item["kind"], string> = { shield: "⛑", rapid: "★", freeze: "⏱", grenade: "✹", fortify: "⛏", life: "♥", bones: "☠" };

function item(ctx: C2D, it: Item, time: number) {
  if (it.life < 3 && Math.floor(time * 8) % 2 === 0) return;
  const cx = (it.x + 0.5) * TS, cy = (it.y + 0.5) * TS + Math.sin(time * 5) * 1.5;
  if (it.kind === "bones") { skull(ctx, cx, cy); return; }
  ctx.fillStyle = grad(ctx, cx, cy - 13, cx, cy + 13, "#fdf4ff", "#c026d3");
  box(ctx, cx - 13, cy - 13, 26, 26, 7);
  ctx.fill();
  ctx.fillStyle = "#2b0433";
  ctx.font = "bold 18px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ICONS[it.kind], cx, cy + 1);
}

function tile(ctx: C2D, c: Cell, x: number, y: number, t: number) {
  if (c === "B") brick(ctx, x, y, false);
  else if (c === "C") brick(ctx, x, y, true);
  else if (c === "S") steel(ctx, x, y);
  else if (c === "W") water(ctx, x, y, t);
  else if (c === "E") eagle(ctx, x, y);
  else if (c === "K") skull(ctx, x + TS / 2, y + TS / 2);
}

export function draw(ctx: C2D, g: Game, fx: Fx, hideMe: boolean) {
  ctx.save();
  ctx.fillStyle = "#0a0f18";
  ctx.fillRect(0, 0, PX, PX);
  if (fx.shake > 0) ctx.translate((Math.random() - 0.5) * fx.shake, (Math.random() - 0.5) * fx.shake);
  ctx.strokeStyle = "rgba(148,163,184,.07)";
  ctx.lineWidth = 1;
  for (let i = 1; i < N; i++) {
    ctx.beginPath(); ctx.moveTo(i * TS, 0); ctx.lineTo(i * TS, PX); ctx.moveTo(0, i * TS); ctx.lineTo(PX, i * TS); ctx.stroke();
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = g.grid[y]![x]!;
    if (c !== "F") tile(ctx, c, x * TS, y * TS, g.time);
  }
  for (const it of g.items) item(ctx, it, g.time);
  for (const f of g.foes) {
    if (f.spawn > 0) {
      const r = 6 + Math.abs(Math.sin(f.spawn * 14)) * 10, cx = (f.x + 0.5) * TS, cy = (f.y + 0.5) * TS;
      ctx.strokeStyle = "#e0f2fe";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
      ctx.stroke();
    } else drawTank(ctx, f, false, g.time);
  }
  if (g.alive && !hideMe) {
    drawTank(ctx, g.me, true, g.time);
    if (g.shield > 0) {
      ctx.strokeStyle = `rgba(125,211,252,${0.6 + Math.sin(g.time * 14) * 0.3})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc((g.me.x + 0.5) * TS, (g.me.y + 0.5) * TS, 19, 0, 7); ctx.stroke();
    }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (g.grid[y]![x] === "F") forest(ctx, x * TS, y * TS); // over the tanks
  for (const s of g.shots) {
    ctx.fillStyle = s.mine ? "#fde047" : "#fb7185";
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.arc(s.x * TS, s.y * TS, 4, 0, 7); ctx.fill();
  }
  ctx.shadowBlur = 0;
  for (const p of fx.parts) {
    if (p.life <= 0) continue;
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.c;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  ctx.font = "bold 14px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const f of fx.floats) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0,0,0,.8)";
    ctx.strokeText(f.text, f.x, f.y);
    ctx.fillStyle = "#fef08a";
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.restore();
  if (fx.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${Math.min(0.8, fx.flash)})`; ctx.fillRect(0, 0, PX, PX); }
}

/** Tiny stage preview for the selector (one flat colour per tile). */
export function thumb(ctx: C2D, grid: Cell[][], size: number) {
  const colors: Record<Cell, string> = { ".": "#0a0f18", B: "#c2602f", C: "#9a4a2a", S: "#cbd5e1", F: "#22863a", W: "#1f6bd6", E: "#f5b718", K: "#eef0e6" };
  const k = size / N;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    ctx.fillStyle = colors[grid[y]![x]!];
    ctx.fillRect(x * k, y * k, Math.ceil(k), Math.ceil(k));
  }
}
