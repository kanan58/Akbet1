// Canvas scene for Crash: midnight-violet space with parallax stars, a rising neon grid, the flight curve, a drawn rocket and
// pooled particles (fire, smoke, sparks, fireworks, debris). Pure drawing, no game logic: the page tells it where the rocket is.
// Performance: one fixed-size particle pool (no allocation per frame), background and rocket pre-rendered once per resize,
// fixed colour palettes (no string building per particle), adaptive quality when frames run long. No images are loaded.
import { clamp, niceStep } from "./crashKit";

export type Phase = "idle" | "flying" | "crashed" | "cashed";
export type Quality = 0 | 1 | 2;           // 0 = reduced motion / data saver, 1 = medium, 2 = full
export interface SceneInput { phase: Phase; mult: number; secs: number; growth: number }
export interface Scene {
  resize(cssW: number, cssH: number, dpr: number): void;
  frame(dt: number, input: SceneInput): void;
  firework(level: number): void;
  explode(): void;
  busy(): boolean;
  setQuality(q: Quality): void;
}

const TAU = Math.PI * 2;
const CAP = 300;                                   // particle pool size
const FLAME = 1, SMOKE = 2, SPARK = 3, FIRE = 4, DEBRIS = 5;
const FLAME_C = ["#fff6b8", "#ffe066", "#ffb02e", "#ff7a1a", "#ff4a1a", "#c42413", "#7a1410", "#3b0d0d"];
const SMOKE_C = ["#e4deff", "#bdb2ff", "#948ad8", "#6a60b0"];
const SPARK_C = ["#fff4b0", "#ffd35a", "#ffb02e"];
const FIRE_C = ["#3cffb0", "#4de1ff", "#ff5ad9", "#ffd35a", "#ff6a3d", "#b388ff"];
const DEBRIS_C = ["#ff9a2e", "#e0501a", "#8a2a12", "#40201a"];

const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const mod = (n: number, m: number) => ((n % m) + m) % m;

interface Layer { n: number; sx: Float32Array; sy: Float32Array; ph: Float32Array; size: number; speed: number; color: string }
function makeLayer(n: number, size: number, speed: number, color: string, seed: number): Layer {
  const r = mulberry(seed), sx = new Float32Array(n), sy = new Float32Array(n), ph = new Float32Array(n);
  for (let i = 0; i < n; i++) { sx[i] = r(); sy[i] = r(); ph[i] = r(); }
  return { n, sx, sy, ph, size, speed, color };
}
// distant constellations: normalized points, joined in order
const CONSTELLATIONS: number[][] = [
  [0.12, 0.2, 0.2, 0.14, 0.29, 0.22, 0.36, 0.12, 0.44, 0.19],
  [0.62, 0.34, 0.7, 0.28, 0.78, 0.36, 0.74, 0.46],
  [0.3, 0.55, 0.38, 0.6, 0.46, 0.52, 0.52, 0.62, 0.6, 0.57],
];

export function createScene(canvas: HTMLCanvasElement, initialQuality: Quality): Scene | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const g: CanvasRenderingContext2D = ctx;

  let q: Quality = initialQuality;
  let W = 320, H = 224, dpr = 1;
  let bg: HTMLCanvasElement | null = null;
  let sprite: HTMLCanvasElement | null = null;
  let S = 24;                                        // rocket size (css px)
  let px0 = 40, px1 = 300, py0 = 20, py1 = 190;      // plot rectangle (rocket never touches the canvas edge)

  const layers = [makeLayer(26, 1.2, 0.25, "#b9a8ff", 11), makeLayer(46, 1.2, 0.6, "#dfe8ff", 22), makeLayer(26, 2, 1.3, "#ffffff", 33)];

  // ---- particle pool
  const kind = new Uint8Array(CAP), col = new Uint8Array(CAP);
  const life = new Float32Array(CAP), maxLife = new Float32Array(CAP), size = new Float32Array(CAP);
  const X = new Float32Array(CAP), Y = new Float32Array(CAP), VX = new Float32Array(CAP), VY = new Float32Array(CAP);
  let head = 0, alive = 0;
  function spawn(k: number, x: number, y: number, vx: number, vy: number, l: number, sz: number, c = 0) {
    const i = head;
    head = (head + 1) % CAP;
    kind[i] = k; X[i] = x; Y[i] = y; VX[i] = vx; VY[i] = vy; life[i] = l; maxLife[i] = l; size[i] = sz; col[i] = c;
  }

  // ---- state
  let tAcc = 0, scroll = 0, shake = 0, flash = 0, ring = 0, ringX = 0, ringY = 0;
  let tMaxS = 10, yMaxS = 2;                         // smoothed view window
  let rx = 0, ry = 0, rot = 0.7;                     // last drawn rocket position and rotation
  let exitT = -1, exitX = 0, exitY = 0;              // rocket flying away after a cash-out (>= 0 while active)
  let lastPhase: Phase = "idle";
  let perf = 1, ema = 0.016;                         // adaptive quality factor from frame time
  const acc = { flame: 0, smoke: 0, spark: 0 };

  const qScale = () => (q === 0 ? 0.25 : q === 1 ? 0.6 : 1) * perf;

  // ------------------------------------------------------------ pre-rendered pieces (rebuilt on resize)
  function buildBg() {
    const c = document.createElement("canvas");
    c.width = Math.ceil(W * dpr); c.height = Math.ceil(H * dpr);
    const b = c.getContext("2d");
    if (!b) return;
    b.scale(dpr, dpr);
    const lg = b.createLinearGradient(0, 0, 0, H);
    lg.addColorStop(0, "#07041f"); lg.addColorStop(0.45, "#170b47"); lg.addColorStop(1, "#0b3170");
    b.fillStyle = lg; b.fillRect(0, 0, W, H);
    const n1 = b.createRadialGradient(W * 0.82, H * 0.18, 0, W * 0.82, H * 0.18, W * 0.55);
    n1.addColorStop(0, "rgba(140,80,255,.28)"); n1.addColorStop(1, "rgba(140,80,255,0)");
    b.fillStyle = n1; b.fillRect(0, 0, W, H);
    const n2 = b.createRadialGradient(W * 0.1, H * 0.95, 0, W * 0.1, H * 0.95, W * 0.6);
    n2.addColorStop(0, "rgba(30,140,255,.30)"); n2.addColorStop(1, "rgba(30,140,255,0)");
    b.fillStyle = n2; b.fillRect(0, 0, W, H);
    bg = c;
  }

  function buildSprite() {
    const w = Math.ceil(2 * S), h = Math.ceil(2.2 * S);
    const c = document.createElement("canvas");
    c.width = Math.ceil(w * dpr); c.height = Math.ceil(h * dpr);
    const r = c.getContext("2d");
    if (!r) return;
    r.scale(dpr, dpr);
    r.translate(w / 2, h / 2 + 0.05 * S);
    const s = S;
    const body = () => {
      r.beginPath();
      r.moveTo(0, -s);
      r.bezierCurveTo(0.62 * s, -0.55 * s, 0.46 * s, 0.3 * s, 0.32 * s, 0.62 * s);
      r.lineTo(-0.32 * s, 0.62 * s);
      r.bezierCurveTo(-0.46 * s, 0.3 * s, -0.62 * s, -0.55 * s, 0, -s);
      r.closePath();
    };
    const fin = () => {
      r.beginPath();
      r.moveTo(-0.28 * s, 0.1 * s);
      r.quadraticCurveTo(-0.8 * s, 0.34 * s, -0.74 * s, 0.8 * s);
      r.lineTo(-0.26 * s, 0.52 * s);
      r.closePath();
      const fg = r.createLinearGradient(-0.8 * s, 0, -0.2 * s, 0);
      fg.addColorStop(0, "#9c1a14"); fg.addColorStop(1, "#ff5a3a");
      r.fillStyle = fg; r.fill();
      r.lineWidth = 0.04 * s; r.strokeStyle = "rgba(20,8,50,.7)"; r.stroke();
    };
    // fins behind the body
    fin();
    r.save(); r.scale(-1, 1); fin(); r.restore();
    // nozzle
    r.fillStyle = "#2c2350"; r.fillRect(-0.2 * s, 0.58 * s, 0.4 * s, 0.12 * s);
    // body, shaded left to right for a rounded, 3D look
    const bgd = r.createLinearGradient(-0.52 * s, 0, 0.52 * s, 0);
    bgd.addColorStop(0, "#a9b6ea"); bgd.addColorStop(0.38, "#ffffff"); bgd.addColorStop(0.72, "#dbe2ff"); bgd.addColorStop(1, "#747dbb");
    body(); r.fillStyle = bgd; r.fill();
    r.save(); body(); r.clip();
    const nose = r.createLinearGradient(-0.5 * s, 0, 0.5 * s, 0);
    nose.addColorStop(0, "#c0281b"); nose.addColorStop(0.4, "#ff7a4a"); nose.addColorStop(1, "#a51d16");
    r.fillStyle = nose; r.fillRect(-s, -1.1 * s, 2 * s, 0.68 * s);
    const band = r.createLinearGradient(-0.5 * s, 0, 0.5 * s, 0);
    band.addColorStop(0, "#a51d16"); band.addColorStop(0.4, "#ff6a3d"); band.addColorStop(1, "#8f1913");
    r.fillStyle = band; r.fillRect(-s, 0.2 * s, 2 * s, 0.1 * s);
    r.fillStyle = "rgba(255,255,255,.55)"; r.fillRect(-0.3 * s, -0.9 * s, 0.07 * s, 1.5 * s);   // specular streak
    r.restore();
    body(); r.lineWidth = 0.05 * s; r.strokeStyle = "rgba(20,8,50,.65)"; r.stroke();
    // porthole
    r.beginPath(); r.arc(0, -0.12 * s, 0.2 * s, 0, TAU); r.fillStyle = "#2a3a6b"; r.fill();
    const pg = r.createRadialGradient(-0.05 * s, -0.19 * s, 0.01 * s, 0, -0.12 * s, 0.16 * s);
    pg.addColorStop(0, "#c8fcff"); pg.addColorStop(0.5, "#34b0ff"); pg.addColorStop(1, "#0d3f9c");
    r.beginPath(); r.arc(0, -0.12 * s, 0.15 * s, 0, TAU); r.fillStyle = pg; r.fill();
    r.beginPath(); r.arc(-0.05 * s, -0.17 * s, 0.045 * s, 0, TAU); r.fillStyle = "rgba(255,255,255,.85)"; r.fill();
    sprite = c;
  }

  function resize(cssW: number, cssH: number, ratio: number) {
    W = Math.max(160, Math.round(cssW)); H = Math.max(120, Math.round(cssH)); dpr = clamp(ratio || 1, 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    S = clamp(W * 0.085, 14, 34);
    px0 = 34 + S; px1 = W - 12 - S * 0.5; py0 = 12 + S * 0.8; py1 = H - 22 - S * 0.6;
    buildBg(); buildSprite();
  }

  // ------------------------------------------------------------ helpers
  const mapX = (t: number) => px0 + (t / tMaxS) * (px1 - px0);
  const mapY = (m: number) => py1 - ((m - 1) / (yMaxS - 1)) * (py1 - py0);

  function emitFlame(tx: number, ty: number, dx: number, dy: number, power: number, dt: number) {
    const k = qScale();
    acc.flame += 85 * power * k * dt; acc.smoke += 22 * power * k * dt; acc.spark += 16 * power * k * dt;
    while (acc.flame >= 1) {
      acc.flame -= 1;
      const sp = 150 + Math.random() * 110, spread = (Math.random() - 0.5) * 70;
      spawn(FLAME, tx + (Math.random() - 0.5) * S * 0.2, ty, -dx * sp - dy * spread, -dy * sp + dx * spread, 0.22 + Math.random() * 0.22, S * (0.15 + Math.random() * 0.12), 0);
    }
    while (acc.smoke >= 1) {
      acc.smoke -= 1;
      spawn(SMOKE, tx - dx * S * 0.3, ty - dy * S * 0.3, -dx * 36 + (Math.random() - 0.5) * 26, -dy * 36 + (Math.random() - 0.5) * 26, 0.9 + Math.random() * 0.6, S * (0.1 + Math.random() * 0.1), 0);
    }
    while (acc.spark >= 1) {
      acc.spark -= 1;
      const sp = 70 + Math.random() * 130, a = (Math.random() - 0.5) * 1.2;
      const bx = -dx * Math.cos(a) + dy * Math.sin(a), by = -dy * Math.cos(a) - dx * Math.sin(a);
      spawn(SPARK, tx, ty, bx * sp, by * sp, 0.45 + Math.random() * 0.45, 1.1 + Math.random() * 1.3, (Math.random() * 3) | 0);
    }
  }

  function firework(level: number) {
    const n = Math.round((16 + level * 9) * Math.min(1, qScale() + 0.25));
    const cx = clamp(rx, 30, W - 30), cy = clamp(ry, 30, H - 40);
    const base = (Math.random() * FIRE_C.length) | 0;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + Math.random() * 0.2, sp = 70 + Math.random() * (90 + level * 25);
      spawn(FIRE, cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.7 + Math.random() * 0.6, 1.6 + Math.random() * 1.6, (base + i) % FIRE_C.length);
    }
    for (let i = 0; i < 8; i++) spawn(SPARK, cx, cy, (Math.random() - 0.5) * 60, -30 - Math.random() * 60, 0.8, 1.8, 0);
  }

  function explode() {
    const k = Math.min(1, qScale() + 0.3), cx = clamp(rx, 10, W - 10), cy = clamp(ry, 10, H - 10);
    const burst = (kd: number, n: number, v0: number, v1: number, l0: number, l1: number, s0: number, s1: number, nc: number) => {
      for (let i = 0; i < Math.round(n * k); i++) {
        const a = Math.random() * TAU, sp = v0 + Math.random() * (v1 - v0);
        spawn(kd, cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, l0 + Math.random() * (l1 - l0), s0 + Math.random() * (s1 - s0), (Math.random() * nc) | 0);
      }
    };
    burst(FLAME, 54, 60, 270, 0.4, 0.9, S * 0.2, S * 0.45, 1);
    burst(SPARK, 44, 110, 380, 0.5, 1.1, 1.4, 2.8, 3);
    burst(DEBRIS, 34, 80, 260, 0.8, 1.5, 2, 4.6, 4);
    burst(SMOKE, 26, 10, 80, 1.2, 2.1, S * 0.2, S * 0.38, 1);
    shake = q === 0 ? 0 : 9; flash = q === 0 ? 0.15 : 0.4; ring = 0.0001; ringX = cx; ringY = cy;
  }

  // ------------------------------------------------------------ drawing
  function drawStars(rate: number) {
    scroll += rate;
    const vis = q === 2 ? 1 : q === 1 ? 0.65 : 0.4;
    for (const L of layers) {
      g.fillStyle = L.color;
      const n = Math.ceil(L.n * vis);
      for (let i = 0; i < n; i++) {
        const x = mod(L.sx[i] * W - scroll * L.speed, W), y = mod(L.sy[i] * H + scroll * L.speed * 0.7, H);
        g.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(tAcc * (0.8 + L.ph[i] * 2.2) + L.ph[i] * 6.28));
        g.fillRect(x, y, L.size, L.size);
      }
    }
    g.globalAlpha = 1;
    if (q === 0) return;
    g.strokeStyle = "rgba(150,180,255,.22)"; g.fillStyle = "rgba(190,210,255,.6)"; g.lineWidth = 1;
    CONSTELLATIONS.forEach((pts, ci) => {
      const ox = mod(ci * 117 - scroll * 0.12, W + 160) - 80;
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const x = ox + pts[i] * W * 0.5, y = pts[i + 1] * H;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      for (let i = 0; i < pts.length; i += 2) g.fillRect(ox + pts[i] * W * 0.5 - 1, pts[i + 1] * H - 1, 2.4, 2.4);
    });
  }

  function drawDrifters() {
    if (q < 2) return;
    const a = mod(tAcc * 0.018, 1.5);
    // tiny astronaut drifting left
    g.save();
    g.translate(W * (1.15 - a), H * 0.3 + Math.sin(tAcc * 0.7) * 9);
    g.rotate(Math.sin(tAcc * 0.4) * 0.5);
    const u = Math.max(5, W * 0.022);
    g.globalAlpha = 0.9;
    g.fillStyle = "#e8ecff"; g.beginPath(); g.ellipse(0, u * 0.9, u * 0.62, u * 0.8, 0, 0, TAU); g.fill();      // body
    g.fillRect(-u * 1.05, u * 0.5, u * 0.5, u * 0.3); g.fillRect(u * 0.55, u * 0.7, u * 0.5, u * 0.3);       // arms
    g.fillRect(-u * 0.5, u * 1.5, u * 0.35, u * 0.7); g.fillRect(u * 0.15, u * 1.5, u * 0.35, u * 0.7);      // legs
    g.beginPath(); g.arc(0, 0, u * 0.62, 0, TAU); g.fillStyle = "#ffffff"; g.fill();                          // helmet
    g.beginPath(); g.ellipse(u * 0.06, 0, u * 0.4, u * 0.3, 0, 0, TAU); g.fillStyle = "#2f7dff"; g.fill();   // visor
    g.restore();
    // satellite drifting right
    g.save();
    g.translate(W * (-0.1 + mod(tAcc * 0.011 + 0.4, 1.3)), H * 0.14 + Math.sin(tAcc * 0.5) * 5);
    g.rotate(0.4);
    const v = Math.max(4, W * 0.016);
    g.globalAlpha = 0.85;
    g.fillStyle = "#9fb1ff"; g.fillRect(-v * 0.6, -v * 0.6, v * 1.2, v * 1.2);
    g.fillStyle = "#3a6bff"; g.fillRect(-v * 2.6, -v * 0.4, v * 1.8, v * 0.8); g.fillRect(v * 0.8, -v * 0.4, v * 1.8, v * 0.8);
    g.fillStyle = "#ff5ad9"; g.fillRect(-v * 0.15, -v * 1.2, v * 0.3, v * 0.6);
    g.restore();
    g.globalAlpha = 1;
  }

  function drawGrid(secs: number, mult: number) {
    g.font = "10px ui-monospace, Menlo, Consolas, monospace";
    g.textBaseline = "middle";
    const tStep = niceStep(tMaxS, 5), yStep = niceStep(yMaxS - 1, 4);
    g.lineWidth = 1;
    g.strokeStyle = "rgba(90,200,255,.13)";
    g.fillStyle = "rgba(170,200,255,.55)";
    g.textAlign = "center";
    g.beginPath();
    for (let t = tStep; t <= tMaxS + 1e-6; t += tStep) {
      const x = Math.round(mapX(t)) + 0.5;
      g.moveTo(x, py0 - S * 0.5); g.lineTo(x, py1);
    }
    g.stroke();
    for (let t = tStep; t <= tMaxS + 1e-6; t += tStep) g.fillText(t + "s", mapX(t), H - 9);
    g.textAlign = "right";
    g.beginPath();
    for (let m = Math.ceil((1 + 1e-6) / yStep) * yStep; m <= yMaxS + 1e-6; m += yStep) {
      if (m <= 1 + 1e-6) continue;
      const y = Math.round(mapY(m)) + 0.5;
      g.moveTo(px0 - S * 0.5, y); g.lineTo(W - 8, y);
    }
    g.stroke();
    for (let m = Math.ceil((1 + 1e-6) / yStep) * yStep; m <= yMaxS + 1e-6; m += yStep) {
      if (m <= 1 + 1e-6) continue;
      g.fillText((m >= 10 ? m.toFixed(0) : m % 1 ? m.toFixed(1) : String(m)) + "x", px0 - S * 0.5 - 4, mapY(m));
    }
    // axes
    g.strokeStyle = "rgba(80,230,255,.55)"; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(px0 - S * 0.5, mapY(1)); g.lineTo(W - 8, mapY(1)); g.moveTo(mapX(0), py0 - S * 0.5); g.lineTo(mapX(0), mapY(1) + 4); g.stroke();
    g.fillText("1x", px0 - S * 0.5 - 4, mapY(1));
    // neon flight guides from the rocket to both axes
    if (secs > 0.05) {
      g.setLineDash([4, 6]); g.strokeStyle = "rgba(80,240,255,.35)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(mapX(secs), mapY(mult)); g.lineTo(mapX(secs), mapY(1)); g.moveTo(mapX(secs), mapY(mult)); g.lineTo(mapX(0), mapY(mult)); g.stroke();
      g.setLineDash([]);
    }
  }

  function drawCurve(secs: number, growth: number, bad: boolean) {
    if (secs <= 0.02) return;
    const N = 44;
    const trace = () => {
      g.beginPath();
      for (let i = 0; i <= N; i++) {
        const t = (secs * i) / N, x = mapX(t), y = mapY(Math.exp(growth * t));
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
    };
    const x0 = mapX(0), x1 = Math.max(x0 + 1, mapX(secs));
    // glow underneath
    trace(); g.lineTo(x1, mapY(1)); g.lineTo(x0, mapY(1)); g.closePath();
    const fg = g.createLinearGradient(0, py0, 0, py1);
    fg.addColorStop(0, bad ? "rgba(255,80,60,.22)" : "rgba(60,230,255,.22)"); fg.addColorStop(1, "rgba(60,230,255,0)");
    g.fillStyle = fg; g.fill();
    const lg = g.createLinearGradient(x0, 0, x1, 0);
    if (bad) { lg.addColorStop(0, "#ff9a3a"); lg.addColorStop(1, "#ff2a2a"); }
    else { lg.addColorStop(0, "#27f2ff"); lg.addColorStop(0.6, "#66ffcf"); lg.addColorStop(1, "#ffd35a"); }
    g.lineCap = "round"; g.lineJoin = "round";
    trace(); g.strokeStyle = bad ? "rgba(255,90,40,.16)" : "rgba(60,230,255,.16)"; g.lineWidth = 10; g.stroke();   // glow = wide faint stroke (no shadowBlur: slow on phones)
    trace(); g.strokeStyle = lg; g.lineWidth = 3; g.stroke();
  }

  function drawParticles(pass: 1 | 2) {
    let style = "";
    g.globalCompositeOperation = "source-over";
    for (let i = 0; i < CAP; i++) {
      const l = life[i];
      if (l <= 0) continue;
      const k = kind[i];
      const inPass = pass === 1 ? k === SMOKE || k === FLAME : k === SPARK || k === FIRE || k === DEBRIS;
      if (!inPass) continue;
      const r = 1 - l / maxLife[i];
      let c: string, a: number;
      if (k === FLAME) { c = FLAME_C[Math.min(7, (r * 8) | 0)]; a = 0.9 * (1 - r * r); }
      else if (k === SMOKE) { c = SMOKE_C[Math.min(3, (r * 4) | 0)]; a = 0.32 * (1 - r); }
      else if (k === SPARK) { c = SPARK_C[col[i] % 3]; a = 1 - r; }
      else if (k === FIRE) { c = FIRE_C[col[i] % FIRE_C.length]; a = 1 - r * r; }
      else { c = DEBRIS_C[Math.min(3, (r * 4) | 0)]; a = 1 - r * 0.8; }
      if (c !== style) { g.fillStyle = c; style = c; }
      g.globalCompositeOperation = k === SMOKE || k === DEBRIS ? "source-over" : "lighter";
      g.globalAlpha = a;
      const s = size[i] * (k === SMOKE ? 1 + r * 1.8 : 1);
      if (s < 2.2) g.fillRect(X[i] - s, Y[i] - s, s * 2, s * 2);
      else { g.beginPath(); g.arc(X[i], Y[i], s, 0, TAU); g.fill(); }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
  }

  function updateParticles(dt: number) {
    let n = 0;
    for (let i = 0; i < CAP; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      if (life[i] <= 0) continue;
      n++;
      const k = kind[i];
      if (k === SMOKE) { VX[i] *= 1 - 1.1 * dt; VY[i] *= 1 - 1.1 * dt; }
      else if (k === FLAME) { size[i] *= 1 - 1.5 * dt; VX[i] *= 1 - 2 * dt; VY[i] *= 1 - 2 * dt; }
      else if (k === SPARK) { VY[i] += 110 * dt; }
      else if (k === FIRE) { VY[i] += 70 * dt; VX[i] *= 1 - 0.9 * dt; VY[i] *= 1 - 0.5 * dt; }
      else { VY[i] += 240 * dt; VX[i] *= 1 - 0.4 * dt; }
      X[i] += VX[i] * dt; Y[i] += VY[i] * dt;
    }
    alive = n;
  }

  // ------------------------------------------------------------ frame
  function frame(dt: number, input: SceneInput) {
    dt = clamp(dt, 0.001, 0.05);
    tAcc += dt;
    ema += (dt - ema) * 0.05;
    perf = ema > 0.028 ? Math.max(0.4, perf - dt * 0.8) : ema < 0.02 ? Math.min(1, perf + dt * 0.3) : perf;   // slow phones draw fewer particles

    const { phase, mult, secs } = input;
    const growth = input.growth > 0 ? input.growth : 0.12;
    if (phase !== lastPhase) {
      if (phase === "cashed") { exitT = 0; exitX = 0; exitY = 0; }
      if (phase === "flying" || phase === "idle") exitT = -1;
      lastPhase = phase;
    }

    // smooth view window: zooms out as the rocket climbs, eases back when a round ends
    const targetT = Math.max(10, secs * 1.12), targetY = Math.max(2, mult * 1.18);
    const ease = Math.min(1, dt * 3.2);
    tMaxS += (targetT - tMaxS) * ease; yMaxS += (targetY - yMaxS) * ease;
    if (yMaxS < 1.05) yMaxS = 1.05;

    // rocket geometry
    const cont = Math.exp(growth * secs);                       // continuous multiplier along the curve
    const ex = mapX(secs), ey = mapY(Math.min(cont, yMaxS * 3));
    const vx = (px1 - px0) / tMaxS, vy = growth * cont * ((py1 - py0) / (yMaxS - 1));
    const ang = phase === "idle" ? 0.62 : clamp(Math.atan2(vx, vy), 0.18, 1.3);      // lean into the climb: steeper as it accelerates
    const wob = phase === "flying" ? Math.sin(tAcc * 9) * 0.02 : Math.sin(tAcc * 2) * 0.015;
    rot += (ang + wob - rot) * Math.min(1, dt * 6);
    const dirX = Math.sin(rot), dirY = -Math.cos(rot);          // unit vector the nose points along
    let bx = ex, by = ey;
    if (exitT >= 0) {
      exitT += dt;
      const sp = 140 + exitT * 520;
      exitX += dirX * sp * dt; exitY += dirY * sp * dt;
      bx += exitX; by += exitY;
    }
    rx = bx; ry = by;
    const gone = exitT >= 0 && (bx > W + S * 2 || by < -S * 2);

    // ---- emissions
    const showRocket = phase !== "crashed" && !gone;
    if (showRocket) {
      const power = phase === "flying" ? 0.8 + Math.min(1, Math.log10(Math.max(1, mult))) * 0.9 : phase === "cashed" ? 1.5 : 0.28;
      emitFlame(bx - dirX * S * 0.66, by - dirY * S * 0.66, dirX, dirY, power, dt);
    }
    updateParticles(dt);

    // ---- draw
    g.save();
    if (shake > 0.2) { g.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); shake *= Math.exp(-dt * 6); } else shake = 0;
    if (bg) g.drawImage(bg, 0, 0, W, H); else { g.fillStyle = "#0b0720"; g.fillRect(0, 0, W, H); }
    const rate = (phase === "flying" ? 6 + Math.min(60, mult * 3) : phase === "cashed" ? 40 : 2) * dt * 10;
    drawStars(rate);
    drawDrifters();
    drawGrid(secs, cont);
    drawCurve(secs, growth, phase === "crashed");
    drawParticles(1);
    if (showRocket && sprite) {
      g.save();
      g.translate(bx, by); g.rotate(rot);
      if (phase === "flying" || phase === "cashed") {                      // flame cone: flickering additive glow right behind the nozzle
        g.globalCompositeOperation = "lighter";
        const fl = S * (0.7 + Math.random() * 0.35) * (phase === "cashed" ? 1.5 : 1);
        const fg = g.createLinearGradient(0, S * 0.6, 0, S * 0.6 + fl);
        fg.addColorStop(0, "rgba(255,230,120,.95)"); fg.addColorStop(0.5, "rgba(255,120,30,.6)"); fg.addColorStop(1, "rgba(255,40,20,0)");
        g.fillStyle = fg; g.beginPath(); g.moveTo(-S * 0.2, S * 0.6); g.lineTo(S * 0.2, S * 0.6); g.lineTo(0, S * 0.6 + fl); g.closePath(); g.fill();
        g.globalCompositeOperation = "source-over";
      }
      g.drawImage(sprite, -S, -1.1 * S - 0.05 * S, 2 * S, 2.2 * S);
      g.restore();
    }
    drawParticles(2);
    if (ring > 0) {                                                       // shockwave
      ring += dt;
      const r = ring * W * 1.8, a = Math.max(0, 1 - ring / 0.55);
      if (a <= 0) ring = 0;
      else { g.strokeStyle = "rgba(255,170,80," + (a * 0.7).toFixed(2) + ")"; g.lineWidth = 3 + a * 5; g.beginPath(); g.arc(ringX, ringY, r, 0, TAU); g.stroke(); }
    }
    if (flash > 0.01) { g.fillStyle = "rgba(255,240,220," + flash.toFixed(2) + ")"; g.fillRect(0, 0, W, H); flash *= Math.exp(-dt * 7); } else flash = 0;
    g.restore();
  }

  return {
    resize,
    frame,
    firework,
    explode,
    busy: () => alive > 0 || shake > 0 || flash > 0 || ring > 0 || (exitT >= 0 && rx <= W + S * 2 && ry >= -S * 2),
    setQuality: (nq) => { q = nq; },
  };
}
