// Plinko board: geometry, colour tiers and the pre-rendered (static) layers. Canvas only: no images, no fonts, no network.
// Everything is drawn in a 320-wide logical space; the canvas scales it to the phone's pixels.

export type Risk = "low" | "med" | "high";
export const RISKS: readonly Risk[] = ["low", "med", "high"];
export const ROW_CHOICES = [8, 12, 16] as const;
export const DEFAULT_ROWS = 12;
export const DEFAULT_RISK: Risk = "med";

export const W = 320;

export interface Geo {
  rows: number;
  w: number;
  h: number;
  cx: number;
  dx: number;
  dy: number;
  y0: number;        // y of the top peg row
  pr: number;        // peg radius
  br: number;        // ball radius
  apexY: number;     // top of the neon triangle
  yBase: number;     // bottom of the neon triangle
  pocketTop: number;
  pocketH: number;
  pw: number;        // pocket width
}

export function makeGeo(rows: number): Geo {
  const dx = Math.min(26, (W - 28) / (rows + 1));
  const y0 = 56;
  const pocketH = 30;
  const dy = Math.min(dx * 0.95, 236 / rows);
  const pr = Math.max(2.2, Math.min(4, dx * 0.16));
  const br = Math.max(4, Math.min(6.5, dx * 0.27));
  const pocketTop = y0 + rows * dy + 6;
  return {
    rows, w: W, h: Math.ceil(pocketTop + pocketH + 12), cx: W / 2, dx, dy, y0, pr, br,
    apexY: y0 - 20, yBase: pocketTop - 2, pocketTop, pocketH, pw: dx - 2,
  };
}

/** Peg x for row i, index j (row i has i + 1 pegs). A ball that has gone right `pos` times in i steps sits above peg (i, pos). */
export const pegX = (g: Geo, i: number, j: number): number => g.cx + (j - i / 2) * g.dx;
export const pegY = (g: Geo, i: number): number => g.y0 + i * g.dy;
export const pegIndex = (i: number, j: number): number => (i * (i + 1)) / 2 + j;
export const pegCount = (rows: number): number => (rows * (rows + 1)) / 2;
export const binX = (g: Geo, k: number): number => g.cx + (k - g.rows / 2) * g.dx;

// ---- Colour tiers: 0 gold (centre) -> 1 emerald -> 2 blue -> 3 purple -> 4 crimson (outer jackpot pockets). ----
// Tiers follow a pocket's distance from the centre, so they track the server's table (the multiplier grows towards the edges).
export interface Tier { light: string; mid: string; dark: string; text: string }
export const TIERS: readonly Tier[] = [
  { light: "#ffe27a", mid: "#f5b718", dark: "#8a5a05", text: "#2a1900" },
  { light: "#7bf5b7", mid: "#12c46f", dark: "#06703f", text: "#032415" },
  { light: "#6cc9ff", mid: "#1f7bff", dark: "#0b3a9c", text: "#ffffff" },
  { light: "#b58cff", mid: "#7a3df0", dark: "#3b1a8f", text: "#ffffff" },
  { light: "#ff6b6b", mid: "#e0143c", dark: "#7a0620", text: "#ffffff" },
];

export function tierOf(k: number, rows: number): number {
  const half = rows / 2;
  const d = Math.abs(k - half);
  return Math.max(0, Math.min(4, Math.round((d / half) * 4)));
}

/** Short label for a pocket (it has to fit ~15px): 99, 5.4, .49 */
export function fmtShort(m: number): string {
  if (m >= 10) return String(Math.round(m));
  if (m >= 1) return String(Number(m.toFixed(1)));
  return "." + String(Math.round(m * 100)).padStart(2, "0");
}
/** Full multiplier text: 99.08, 5.4, 0.49 */
export function fmtMult(m: number): string {
  return String(Number(m.toFixed(2)));
}

// ---- Offscreen layers ----
function mkCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Glossy chrome sphere with a specular highlight. */
export function makePegSprite(g: Geo, sc: number): HTMLCanvasElement {
  const size = Math.ceil((g.pr * 2 + 4) * sc);
  const c = mkCanvas(size, size);
  const ctx = c.getContext("2d")!;
  const m = size / 2;
  const r = g.pr * sc;
  const body = ctx.createRadialGradient(m - r * 0.35, m - r * 0.4, r * 0.1, m, m, r);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(0.28, "#e3e9f5");
  body.addColorStop(0.62, "#8f9ab3");
  body.addColorStop(1, "#2f3850");
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2); ctx.fill();
  const bounce = ctx.createRadialGradient(m + r * 0.4, m + r * 0.5, 0, m + r * 0.4, m + r * 0.5, r * 0.7);
  bounce.addColorStop(0, "rgba(90,220,255,.45)");
  bounce.addColorStop(1, "rgba(90,220,255,0)");
  ctx.fillStyle = bounce;
  ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,.95)";
  ctx.beginPath(); ctx.arc(m - r * 0.36, m - r * 0.4, Math.max(0.6 * sc, r * 0.2), 0, Math.PI * 2); ctx.fill();
  return c;
}

/** Glossy crimson / gold energy ball. */
export function makeBallSprite(g: Geo, sc: number): HTMLCanvasElement {
  const pad = 6;
  const size = Math.ceil((g.br * 2 + pad * 2) * sc);
  const c = mkCanvas(size, size);
  const ctx = c.getContext("2d")!;
  const m = size / 2;
  const r = g.br * sc;
  const halo = ctx.createRadialGradient(m, m, r * 0.6, m, m, r + pad * sc);
  halo.addColorStop(0, "rgba(255,190,60,.55)");
  halo.addColorStop(1, "rgba(255,120,20,0)");
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(m, m, r + pad * sc, 0, Math.PI * 2); ctx.fill();
  const body = ctx.createRadialGradient(m - r * 0.35, m - r * 0.4, r * 0.08, m, m, r);
  body.addColorStop(0, "#fff6c2");
  body.addColorStop(0.3, "#ffb03a");
  body.addColorStop(0.62, "#f0262f");
  body.addColorStop(1, "#7d0518");
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(255,214,110,.9)";
  ctx.lineWidth = Math.max(0.8, sc * 0.9);
  ctx.beginPath(); ctx.arc(m, m, r - ctx.lineWidth / 2, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,.92)";
  ctx.beginPath(); ctx.ellipse(m - r * 0.33, m - r * 0.4, r * 0.28, r * 0.17, -0.6, 0, Math.PI * 2); ctx.fill();
  return c;
}

/** One beveled 3D slot per colour tier. */
export function makePocketSprites(g: Geo, sc: number): HTMLCanvasElement[] {
  return TIERS.map((t) => {
    const w = Math.ceil(g.pw * sc), h = Math.ceil(g.pocketH * sc);
    const c = mkCanvas(w, h);
    const ctx = c.getContext("2d")!;
    const rad = 5 * sc;
    rr(ctx, 0.5, 0.5, w - 1, h - 1, rad);
    const base = ctx.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0, t.light); base.addColorStop(0.45, t.mid); base.addColorStop(1, t.dark);
    ctx.fillStyle = base; ctx.fill();
    // bevel: light top/left edge, dark bottom/right edge
    ctx.lineWidth = Math.max(1, sc * 1.1);
    ctx.save(); rr(ctx, 0.5, 0.5, w - 1, h - 1, rad); ctx.clip();
    ctx.strokeStyle = "rgba(255,255,255,.55)";
    ctx.beginPath(); ctx.moveTo(1, h - rad); ctx.lineTo(1, rad); ctx.quadraticCurveTo(1, 1, rad, 1); ctx.lineTo(w - rad, 1); ctx.stroke();
    ctx.strokeStyle = "rgba(0,0,0,.45)";
    ctx.beginPath(); ctx.moveTo(w - 1, rad); ctx.lineTo(w - 1, h - rad); ctx.quadraticCurveTo(w - 1, h - 1, w - rad, h - 1); ctx.lineTo(rad, h - 1); ctx.stroke();
    // inner recess shadow at the top, glossy sheen over the upper half
    const sh = ctx.createLinearGradient(0, 0, 0, h * 0.35);
    sh.addColorStop(0, "rgba(0,0,0,.35)"); sh.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sh; ctx.fillRect(0, 0, w, h * 0.35);
    const gl = ctx.createLinearGradient(0, h * 0.08, 0, h * 0.55);
    gl.addColorStop(0, "rgba(255,255,255,.5)"); gl.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gl; rr(ctx, w * 0.1, h * 0.1, w * 0.8, h * 0.42, 4 * sc); ctx.fill();
    ctx.restore();
    rr(ctx, 0.5, 0.5, w - 1, h - 1, rad);
    ctx.strokeStyle = "rgba(10,4,30,.85)"; ctx.lineWidth = Math.max(1, sc * 0.8); ctx.stroke();
    return c;
  });
}

/** Midnight backdrop, sparkles, neon triangle, chrome pegs and the golden drop nozzle. Drawn once per size / row count. */
export function makeStaticLayer(g: Geo, sc: number, pegSprite: HTMLCanvasElement): HTMLCanvasElement {
  const c = mkCanvas(g.w * sc, g.h * sc);
  const ctx = c.getContext("2d")!;
  ctx.setTransform(sc, 0, 0, sc, 0, 0);

  // backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, g.h);
  bg.addColorStop(0, "#07031a"); bg.addColorStop(0.5, "#190c46"); bg.addColorStop(1, "#0b0f3a");
  ctx.fillStyle = bg;
  rr(ctx, 0, 0, g.w, g.h, 14); ctx.fill();
  ctx.save();
  rr(ctx, 0, 0, g.w, g.h, 14); ctx.clip();
  const glow = ctx.createRadialGradient(g.cx, g.h * 0.55, 10, g.cx, g.h * 0.55, g.w * 0.72);
  glow.addColorStop(0, "rgba(130,80,255,.34)"); glow.addColorStop(0.6, "rgba(60,40,200,.12)"); glow.addColorStop(1, "rgba(60,40,200,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, g.w, g.h);
  // stars and 4-point sparkles (deterministic)
  const rnd = lcg(7 + g.rows);
  for (let i = 0; i < 46; i++) {
    const x = rnd() * g.w, y = rnd() * g.h, r = 0.35 + rnd() * 0.75;
    ctx.fillStyle = `rgba(210,225,255,${(0.25 + rnd() * 0.55).toFixed(2)})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  for (let i = 0; i < 9; i++) {
    const x = rnd() * g.w, y = rnd() * g.h, s = 2.2 + rnd() * 2.6;
    ctx.fillStyle = i % 3 === 0 ? "rgba(255,226,140,.8)" : "rgba(150,235,255,.75)";
    ctx.beginPath();
    ctx.moveTo(x, y - s); ctx.quadraticCurveTo(x, y, x + s, y); ctx.quadraticCurveTo(x, y, x, y + s);
    ctx.quadraticCurveTo(x, y, x - s, y); ctx.quadraticCurveTo(x, y, x, y - s); ctx.fill();
  }
  ctx.restore();

  // neon triangle
  const hw = ((g.rows + 1) * g.dx) / 2 + 4;
  const tri = () => { ctx.beginPath(); ctx.moveTo(g.cx, g.apexY); ctx.lineTo(g.cx + hw, g.yBase); ctx.lineTo(g.cx - hw, g.yBase); ctx.closePath(); };
  const panel = ctx.createLinearGradient(0, g.apexY, 0, g.yBase);
  panel.addColorStop(0, "rgba(70,90,255,.05)"); panel.addColorStop(1, "rgba(70,90,255,.2)");
  tri(); ctx.fillStyle = panel; ctx.fill();
  ctx.save();
  ctx.lineJoin = "round";
  ctx.shadowColor = "#22d3ff"; ctx.shadowBlur = 14;
  ctx.strokeStyle = "#1fb6ff"; ctx.lineWidth = 2.6; tri(); ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = "#bff6ff"; ctx.lineWidth = 0.9; tri(); ctx.stroke();
  ctx.restore();

  // chrome pegs
  const half = pegSprite.width / 2 / sc;
  for (let i = 0; i < g.rows; i++) {
    for (let j = 0; j <= i; j++) ctx.drawImage(pegSprite, pegX(g, i, j) - half, pegY(g, i) - half, half * 2, half * 2);
  }

  // golden drop nozzle (funnel + rings) at the apex
  const nx = g.cx, top = 8, bot = 30;
  const metal = ctx.createLinearGradient(nx - 20, 0, nx + 20, 0);
  metal.addColorStop(0, "#6b3d04"); metal.addColorStop(0.22, "#ffe27a"); metal.addColorStop(0.45, "#fff6c8");
  metal.addColorStop(0.7, "#e0a21a"); metal.addColorStop(1, "#5e3503");
  ctx.save();
  ctx.shadowColor = "rgba(255,190,50,.65)"; ctx.shadowBlur = 10;
  ctx.fillStyle = metal;
  ctx.beginPath(); ctx.moveTo(nx - 20, top); ctx.lineTo(nx + 20, top); ctx.lineTo(nx + 7, bot); ctx.lineTo(nx - 7, bot); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#1a0b05";
  ctx.beginPath(); ctx.ellipse(nx, top, 17, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.lineWidth = 2.4; ctx.strokeStyle = metal;
  ctx.beginPath(); ctx.ellipse(nx, top, 19.5, 4.8, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(nx, bot, 7.5, 2.4, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.moveTo(nx - 14, top + 3); ctx.lineTo(nx - 5, bot - 2); ctx.stroke();
  return c;
}
