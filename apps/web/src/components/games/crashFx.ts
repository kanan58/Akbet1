// Crash canvas engine: cyber-space backdrop, graph, rocket, pooled particles, explosion, fireworks.
// Pure drawing + simulation, no React and no images (everything is drawn with paths and gradients).
// Logical size is W x H; the caller scales the canvas by the device pixel ratio.

export const W = 360;
export const H = 240;
const PL = 36, PR = 12, PT = 16, PB = 26;
const PW = W - PL - PR, PH = H - PT - PB;
const MAXP = 260;
export const MILESTONES = [2, 5, 10, 50, 100] as const;

const FIRE = 0, SMOKE = 1, SPARK = 2, DEBRIS = 3;
const SPARK_COLORS = ["#ffd24a", "#7df9ff", "#ff6bd6", "#ffffff", "#ff8a3d"];

export type Phase = "idle" | "flying" | "crashed" | "cashed";
export type FxEvent = { type: "milestone"; level: number } | { type: "explode" };

export interface Labels { ready: string; crashed: string; cashed: string }

export interface Fx {
  phase: Phase;
  clock: number;
  phaseAt: number;
  t: number;
  mult: number;
  growth: number;
  shake: number;
  flash: number;
  ring: number;
  rx: number; ry: number; ang: number;
  escape: number;
  ms: number;
  pop: { text: string; x: number; y: number; age: number }[];
  px: Float32Array; py: Float32Array; vx: Float32Array; vy: Float32Array;
  life: Float32Array; max: Float32Array; size: Float32Array;
  kind: Uint8Array; col: Uint8Array;
  head: number;
  stars: Float32Array;
  low: boolean;
  reduced: boolean;
  acc: number;
  smokeAcc: number;
  labels: Labels;
  note: string;
}

export interface Layers { bg: HTMLCanvasElement; rocket: HTMLCanvasElement; fire: HTMLCanvasElement; smoke: HTMLCanvasElement }

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function makeFx(low: boolean, reduced: boolean, labels: Labels): Fx {
  const n = low ? 28 : 54;
  const stars = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    stars[i * 4] = Math.random() * W;
    stars[i * 4 + 1] = Math.random() * H;
    stars[i * 4 + 2] = i % 3;            // parallax layer 0 far .. 2 near
    stars[i * 4 + 3] = Math.random() * 6.28;
  }
  return {
    phase: "idle", clock: 0, phaseAt: 0, t: 0, mult: 1, growth: 0.1, shake: 0, flash: 0, ring: -1,
    rx: PL + 16, ry: H - PB - 12, ang: -0.7, escape: 0, ms: 0, pop: [],
    px: new Float32Array(MAXP), py: new Float32Array(MAXP), vx: new Float32Array(MAXP), vy: new Float32Array(MAXP),
    life: new Float32Array(MAXP), max: new Float32Array(MAXP).fill(1), size: new Float32Array(MAXP),
    kind: new Uint8Array(MAXP), col: new Uint8Array(MAXP), head: 0, stars, low, reduced, acc: 0, smokeAcc: 0, labels, note: "",
  };
}

export function resetFx(fx: Fx) {
  fx.phase = "idle"; fx.phaseAt = fx.clock; fx.t = 0; fx.mult = 1; fx.shake = 0; fx.flash = 0; fx.ring = -1;
  fx.escape = 0; fx.ms = 0; fx.pop.length = 0; fx.note = ""; fx.life.fill(0);
}

// ---------- particle pool (ring buffer: the oldest particle is recycled, nothing is allocated per frame) ----------
function emit(fx: Fx, kind: number, x: number, y: number, vx: number, vy: number, life: number, size: number, col = 0) {
  const i = fx.head;
  fx.head = (i + 1) % MAXP;
  fx.px[i] = x; fx.py[i] = y; fx.vx[i] = vx; fx.vy[i] = vy;
  fx.life[i] = life; fx.max[i] = life; fx.size[i] = size; fx.kind[i] = kind; fx.col[i] = col;
}

function burst(fx: Fx, x: number, y: number, n: number, speed: number, kinds: number[]) {
  const k = fx.low ? Math.ceil(n * 0.55) : n;
  for (let i = 0; i < k; i++) {
    const a = Math.random() * 6.283, s = rnd(speed * 0.25, speed);
    const kind = kinds[i % kinds.length]!;
    emit(fx, kind, x, y, Math.cos(a) * s, Math.sin(a) * s, kind === SMOKE ? rnd(0.9, 1.6) : rnd(0.4, 1.0), kind === FIRE ? rnd(6, 11) : kind === SMOKE ? rnd(6, 10) : rnd(1.4, 2.4), (Math.random() * SPARK_COLORS.length) | 0);
  }
}

// ---------- axes ----------
function scales(fx: Fx) {
  return { xMax: Math.max(10, fx.t * 1.18), yMax: Math.max(3, 1 + (fx.mult - 1) * 1.22) };
}
const gx = (t: number, xMax: number) => PL + (t / xMax) * PW;
const gy = (m: number, yMax: number) => H - PB - ((m - 1) / (yMax - 1)) * PH;

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-6))));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

// ---------- simulation ----------
export function update(fx: Fx, dtRaw: number, flying: boolean, t: number, mult: number, growth: number): FxEvent[] {
  const dt = Math.min(0.05, Math.max(0, dtRaw));
  const ev: FxEvent[] = [];
  fx.clock += dt;

  // (resuming mid-round: milestones already passed do not replay)
  if (flying && fx.phase === "idle") { fx.phase = "flying"; fx.phaseAt = fx.clock; fx.ms = MILESTONES.filter((m) => mult >= m).length; }
  if (fx.phase === "flying" && flying) {
    fx.t = t; fx.mult = mult; fx.growth = growth;
    while (fx.ms < MILESTONES.length && mult >= MILESTONES[fx.ms]!) {
      const lv = MILESTONES[fx.ms]!;
      fx.ms++;
      burst(fx, fx.rx, fx.ry, 34, 120, [SPARK, SPARK, FIRE]);
      fx.pop.push({ text: lv + "x", x: fx.rx, y: fx.ry - 14, age: 0 });
      if (fx.pop.length > 3) fx.pop.shift();
      ev.push({ type: "milestone", level: lv });
    }
  }

  // rocket position follows the end of the curve
  const { xMax, yMax } = scales(fx);
  const tx = gx(fx.t, xMax), ty = gy(fx.mult, yMax);
  const dxdt = PW / xMax, dydt = -(PH / (yMax - 1)) * fx.growth * fx.mult;
  const target = fx.phase === "idle" ? -0.62 : Math.max(-1.3, Math.min(-0.25, Math.atan2(dydt, dxdt)));
  fx.ang += (target - fx.ang) * Math.min(1, dt * 6);
  const dirx = Math.cos(fx.ang), diry = Math.sin(fx.ang);
  if (fx.phase === "cashed") {
    fx.escape += dt;
    fx.rx = tx + dirx * fx.escape * 260;
    fx.ry = ty + diry * fx.escape * 260;
  } else {
    fx.rx = fx.phase === "idle" ? PL + 16 : tx;
    fx.ry = fx.phase === "idle" ? H - PB - 12 : ty;
  }

  // engine exhaust
  const alive = fx.phase === "flying" || fx.phase === "idle" || (fx.phase === "cashed" && fx.escape < 1.1);
  if (alive) {
    const power = fx.phase === "idle" ? 0.35 : 1;
    const rate = (fx.low ? 38 : 70) * power;
    fx.acc += rate * dt;
    const tailx = fx.rx - dirx * 13, taily = fx.ry - diry * 13;
    while (fx.acc >= 1) {
      fx.acc -= 1;
      const sp = rnd(70, 130) * power;
      emit(fx, FIRE, tailx + rnd(-1.5, 1.5), taily + rnd(-1.5, 1.5), -dirx * sp + rnd(-18, 18), -diry * sp + rnd(-18, 18), rnd(0.3, 0.55), rnd(5, 8));
    }
    fx.smokeAcc += (fx.low ? 12 : 26) * power * dt;
    while (fx.smokeAcc >= 1) {
      fx.smokeAcc -= 1;
      emit(fx, SMOKE, tailx - dirx * 4, taily - diry * 4, -dirx * rnd(18, 36) + rnd(-10, 10), -diry * rnd(18, 36) + rnd(-10, 10) - 6, rnd(0.8, 1.4), rnd(4, 6));
    }
    if (!fx.low && Math.random() < dt * 14 * power) {
      emit(fx, SPARK, tailx, taily, -dirx * rnd(40, 110) + rnd(-30, 30), -diry * rnd(40, 110) + rnd(-30, 30), rnd(0.5, 0.9), 1.6, 0);
    }
  }

  // particles
  for (let i = 0; i < MAXP; i++) {
    if (fx.life[i]! <= 0) continue;
    fx.life[i]! -= dt;
    fx.px[i]! += fx.vx[i]! * dt;
    fx.py[i]! += fx.vy[i]! * dt;
    const k = fx.kind[i]!;
    if (k === SPARK || k === DEBRIS) fx.vy[i]! += 110 * dt;
    else if (k === SMOKE) { fx.vx[i]! *= 1 - dt * 0.9; fx.vy[i]! *= 1 - dt * 0.9; }
  }
  for (const p of fx.pop) { p.age += dt; p.y -= 14 * dt; }
  fx.pop = fx.pop.filter((p) => p.age < 1.2);
  fx.shake = Math.max(0, fx.shake - dt * 2.4);
  fx.flash = Math.max(0, fx.flash - dt * 3.2);
  if (fx.ring >= 0) { fx.ring += dt; if (fx.ring > 0.8) fx.ring = -1; }
  return ev;
}

/** The server settled the round as crashed at `cp`. */
export function crashAt(fx: Fx, cp: number, growth: number) {
  if (fx.phase === "crashed") return;
  fx.growth = growth || fx.growth;
  fx.mult = Math.max(1, cp);
  fx.t = Math.log(fx.mult) / fx.growth;
  fx.phase = "crashed"; fx.phaseAt = fx.clock;
  const { xMax, yMax } = scales(fx);
  fx.rx = gx(fx.t, xMax); fx.ry = gy(fx.mult, yMax);
  burst(fx, fx.rx, fx.ry, 62, 230, [FIRE, FIRE, SPARK, DEBRIS]);
  burst(fx, fx.rx, fx.ry, 18, 60, [SMOKE]);
  fx.shake = fx.reduced ? 0 : 1; fx.flash = 1; fx.ring = 0;
}

/** The player cashed out at `mult`: the rocket flies off, the round is over for them. */
export function cashedAt(fx: Fx, mult: number, growth: number, note: string) {
  if (fx.phase === "cashed" || fx.phase === "crashed") return;
  fx.growth = growth || fx.growth;
  fx.mult = Math.max(1, mult);
  fx.t = Math.log(fx.mult) / fx.growth;
  fx.phase = "cashed"; fx.phaseAt = fx.clock; fx.escape = 0; fx.note = note;
  burst(fx, fx.rx, fx.ry, 40, 140, [SPARK, SPARK, SPARK, FIRE]);
}

// ---------- sprites ----------
function layer(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return [c, c.getContext("2d")!];
}

function softSprite(stops: [number, string][]): HTMLCanvasElement {
  const [c, g] = layer(32, 32);
  const r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  for (const [o, col] of stops) r.addColorStop(o, col);
  g.fillStyle = r; g.fillRect(0, 0, 32, 32);
  return c;
}

function makeRocket(sc: number): HTMLCanvasElement {
  const [c, g] = layer(60 * sc, 36 * sc);
  g.scale(sc, sc); g.translate(2, 2);
  // fins (back, red)
  g.fillStyle = "#c8281e";
  g.beginPath(); g.moveTo(10, 16); g.lineTo(2, 2); g.lineTo(22, 10); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(10, 16); g.lineTo(2, 30); g.lineTo(22, 22); g.closePath(); g.fill();
  g.fillStyle = "#ff5a3c";
  g.beginPath(); g.moveTo(10, 16); g.lineTo(4, 5); g.lineTo(16, 11); g.closePath(); g.fill();
  // body
  const body = g.createLinearGradient(0, 4, 0, 28);
  body.addColorStop(0, "#ffffff"); body.addColorStop(0.5, "#dfe6f5"); body.addColorStop(1, "#8d9ac2");
  g.fillStyle = body;
  g.beginPath(); g.moveTo(8, 16); g.bezierCurveTo(8, 6, 30, 3, 54, 16); g.bezierCurveTo(30, 29, 8, 26, 8, 16); g.fill();
  // nose cone
  const nose = g.createLinearGradient(0, 8, 0, 24);
  nose.addColorStop(0, "#ff6a4a"); nose.addColorStop(1, "#b3191a");
  g.fillStyle = nose;
  g.beginPath(); g.moveTo(54, 16); g.bezierCurveTo(48, 9, 42, 7.6, 38, 7.6); g.lineTo(38, 24.4); g.bezierCurveTo(42, 24.4, 48, 23, 54, 16); g.fill();
  // belly shade + highlight
  g.fillStyle = "rgba(30,40,90,.25)";
  g.beginPath(); g.moveTo(10, 19); g.bezierCurveTo(24, 26, 40, 25, 50, 18.5); g.bezierCurveTo(38, 27.5, 18, 28, 10, 19); g.fill();
  g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = 1.6; g.lineCap = "round";
  g.beginPath(); g.moveTo(14, 11); g.bezierCurveTo(24, 7, 34, 7.5, 42, 10); g.stroke();
  // window
  g.fillStyle = "#ffcf4a"; g.beginPath(); g.arc(28, 15.5, 6, 0, 6.283); g.fill();
  const win = g.createRadialGradient(26.5, 13.5, 0.5, 28, 15.5, 5);
  win.addColorStop(0, "#9ff3ff"); win.addColorStop(1, "#1a55c8");
  g.fillStyle = win; g.beginPath(); g.arc(28, 15.5, 4.6, 0, 6.283); g.fill();
  g.fillStyle = "rgba(255,255,255,.9)"; g.beginPath(); g.arc(26.4, 13.6, 1.3, 0, 6.283); g.fill();
  // engine nozzle
  g.fillStyle = "#4a3f6b"; g.fillRect(5, 11.5, 4, 9);
  return c;
}

function makeBackground(sc: number): HTMLCanvasElement {
  const [c, g] = layer(W * sc, H * sc);
  g.scale(sc, sc);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#07031f"); sky.addColorStop(0.55, "#1a0f5c"); sky.addColorStop(1, "#0c3a86");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.8, H * 0.95, 4, W * 0.8, H * 0.95, W * 0.7);
  glow.addColorStop(0, "rgba(80,190,255,.40)"); glow.addColorStop(1, "rgba(80,190,255,0)");
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  const nebula = g.createRadialGradient(W * 0.2, H * 0.3, 2, W * 0.2, H * 0.3, W * 0.45);
  nebula.addColorStop(0, "rgba(190,80,255,.22)"); nebula.addColorStop(1, "rgba(190,80,255,0)");
  g.fillStyle = nebula; g.fillRect(0, 0, W, H);
  // constellations
  const groups = [[[40, 36], [62, 52], [88, 44], [104, 66]], [[250, 30], [272, 46], [300, 38], [318, 58], [296, 74]], [[170, 22], [190, 34], [212, 24]]];
  g.strokeStyle = "rgba(160,200,255,.22)"; g.lineWidth = 0.7; g.fillStyle = "rgba(220,235,255,.8)";
  for (const grp of groups) {
    g.beginPath(); grp.forEach(([x, y], i) => (i ? g.lineTo(x!, y!) : g.moveTo(x!, y!))); g.stroke();
    for (const [x, y] of grp) { g.beginPath(); g.arc(x!, y!, 1.3, 0, 6.283); g.fill(); }
  }
  return c;
}

export function makeLayers(sc: number): Layers {
  return {
    bg: makeBackground(sc),
    rocket: makeRocket(sc),
    fire: softSprite([[0, "rgba(255,250,210,1)"], [0.25, "rgba(255,190,60,.95)"], [0.6, "rgba(255,80,20,.55)"], [1, "rgba(255,40,0,0)"]]),
    smoke: softSprite([[0, "rgba(210,205,235,.55)"], [0.6, "rgba(140,130,190,.25)"], [1, "rgba(100,90,160,0)"]]),
  };
}

// ---------- drawing ----------
const multColor = (m: number) => (m < 2 ? "#39ff88" : m < 10 ? "#ffd24a" : "#ff4d2e");

export function render(ctx: CanvasRenderingContext2D, fx: Fx, L: Layers, sc: number) {
  ctx.setTransform(sc, 0, 0, sc, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  if (fx.shake > 0) ctx.translate((Math.random() - 0.5) * fx.shake * 7, (Math.random() - 0.5) * fx.shake * 7);
  ctx.drawImage(L.bg, 0, 0, W, H);

  // parallax stars drift down-left: the rocket climbs up-right
  const speed = fx.phase === "flying" ? 1 : 0.15;
  const n = fx.stars.length / 4;
  for (let i = 0; i < n; i++) {
    const layerIx = fx.stars[i * 4 + 2]!;
    const v = (6 + layerIx * 10) * speed * 0.016;
    let x = fx.stars[i * 4]! - v * 1.2, y = fx.stars[i * 4 + 1]! + v * 0.7;
    if (x < 0) x += W; if (y > H) y -= H;
    fx.stars[i * 4] = x; fx.stars[i * 4 + 1] = y;
    const tw = 0.55 + 0.45 * Math.sin(fx.clock * (1.5 + layerIx) + fx.stars[i * 4 + 3]!);
    ctx.globalAlpha = (0.35 + layerIx * 0.25) * tw;
    ctx.fillStyle = "#fff";
    const r = 0.6 + layerIx * 0.45;
    ctx.fillRect(x, y, r, r);
  }
  ctx.globalAlpha = 1;
  if (!fx.low) drawDrifters(ctx, fx);

  // grid + labels
  const { xMax, yMax } = scales(fx);
  ctx.lineWidth = 0.6; ctx.font = "8px system-ui, sans-serif"; ctx.fillStyle = "rgba(170,215,255,.7)";
  const sm = niceStep((yMax - 1) / 4);
  ctx.strokeStyle = "rgba(90,200,255,.18)";
  ctx.beginPath();
  for (let m = 1 + sm; m < yMax; m += sm) { const y = gy(m, yMax); ctx.moveTo(PL, y); ctx.lineTo(W - PR, y); }
  const st = niceStep(xMax / 5);
  for (let s = st; s < xMax; s += st) { const x = gx(s, xMax); ctx.moveTo(x, PT); ctx.lineTo(x, H - PB); }
  ctx.stroke();
  ctx.textAlign = "right";
  for (let m = 1 + sm; m < yMax; m += sm) ctx.fillText((Math.round(m * 100) / 100) + "x", PL - 4, gy(m, yMax) + 3);
  ctx.textAlign = "center";
  for (let s = st; s < xMax; s += st) ctx.fillText(Math.round(s) + "s", gx(s, xMax), H - PB + 11);
  ctx.strokeStyle = "rgba(125,249,255,.55)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PL, PT); ctx.lineTo(PL, H - PB); ctx.lineTo(W - PR, H - PB); ctx.stroke();

  // flight curve: soft wide glow under a bright core, cyan at the start to gold at the rocket
  if (fx.phase !== "idle" && fx.t > 0.02) {
    const steps = 44;
    const x1 = gx(fx.t, xMax), y1 = gy(fx.mult, yMax);
    const grad = ctx.createLinearGradient(PL, H - PB, x1, y1);
    grad.addColorStop(0, "#19c9ff"); grad.addColorStop(0.65, "#7df9ff"); grad.addColorStop(1, "#ffd24a");
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = (fx.t * i) / steps;
        const x = gx(t, xMax), y = gy(Math.exp(fx.growth * t), yMax);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.strokeStyle = grad;
      ctx.globalAlpha = pass ? 1 : 0.22;
      ctx.lineWidth = pass ? 2.4 : 8;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // smoke below the rocket, then rocket, then additive fire / sparks on top
  for (let i = 0; i < MAXP; i++) {
    if (fx.life[i]! <= 0 || fx.kind[i] !== SMOKE) continue;
    const f = fx.life[i]! / fx.max[i]!;
    const s = fx.size[i]! * (1.6 - f * 0.9);
    ctx.globalAlpha = Math.min(1, f * 1.4) * 0.8;
    ctx.drawImage(L.smoke, fx.px[i]! - s, fx.py[i]! - s, s * 2, s * 2);
  }
  ctx.globalAlpha = 1;

  if (fx.phase !== "crashed") {
    ctx.save();
    ctx.translate(fx.rx, fx.ry); ctx.rotate(fx.ang);
    if (fx.phase === "cashed") ctx.globalAlpha = Math.max(0, 1 - fx.escape * 0.8);
    if (fx.phase === "flying" || fx.phase === "cashed") { // live flame core flickers over the particles
      const fl = 11 + Math.random() * 6;
      const fg = ctx.createLinearGradient(-8, 0, -8 - fl, 0);
      fg.addColorStop(0, "rgba(255,240,170,.95)"); fg.addColorStop(0.5, "rgba(255,130,30,.8)"); fg.addColorStop(1, "rgba(255,40,0,0)");
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.moveTo(-8, -4); ctx.lineTo(-8 - fl, 0); ctx.lineTo(-8, 4); ctx.closePath(); ctx.fill();
    }
    ctx.drawImage(L.rocket, -28, -16, 60, 36);
    ctx.restore();
  }

  ctx.globalCompositeOperation = "lighter";
  let lastCol = -1;
  for (let i = 0; i < MAXP; i++) {
    if (fx.life[i]! <= 0) continue;
    const k = fx.kind[i]!;
    if (k === SMOKE) continue;
    const f = fx.life[i]! / fx.max[i]!;
    if (k === FIRE) {
      const s = fx.size[i]! * (0.35 + f * 0.75);
      ctx.globalAlpha = Math.min(1, f * 1.6);
      ctx.drawImage(L.fire, fx.px[i]! - s, fx.py[i]! - s, s * 2, s * 2);
    } else {
      const c = fx.col[i]!;
      if (c !== lastCol) { ctx.fillStyle = SPARK_COLORS[c % SPARK_COLORS.length]!; lastCol = c; }
      ctx.globalAlpha = Math.min(1, f * 1.8);
      const s = fx.size[i]! * (0.5 + f * 0.6);
      ctx.fillRect(fx.px[i]! - s / 2, fx.py[i]! - s / 2, s, s);
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";

  if (fx.ring >= 0) { // explosion shock wave
    const r = fx.ring * 150, a = 1 - fx.ring / 0.8;
    ctx.strokeStyle = `rgba(255,170,70,${a.toFixed(2)})`; ctx.lineWidth = 3 * a + 0.5;
    ctx.beginPath(); ctx.arc(fx.rx, fx.ry, r, 0, 6.283); ctx.stroke();
  }

  ctx.font = "800 15px system-ui, sans-serif"; ctx.textAlign = "center";
  for (const p of fx.pop) {
    ctx.globalAlpha = Math.max(0, 1 - p.age / 1.2);
    ctx.fillStyle = "#ffd24a"; ctx.strokeStyle = "rgba(0,0,0,.6)"; ctx.lineWidth = 3;
    ctx.strokeText(p.text, p.x, p.y); ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;

  drawMultiplier(ctx, fx);
  if (fx.flash > 0) { ctx.fillStyle = `rgba(255,190,110,${(fx.flash * 0.45).toFixed(2)})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

function drawDrifters(ctx: CanvasRenderingContext2D, fx: Fx) {
  // tiny neon astronaut and a satellite, drifting slowly in the background
  const ax = 58 + Math.sin(fx.clock * 0.3) * 10, ay = 92 + Math.cos(fx.clock * 0.4) * 7;
  ctx.save(); ctx.translate(ax, ay); ctx.rotate(Math.sin(fx.clock * 0.5) * 0.35);
  ctx.globalAlpha = 0.85; ctx.strokeStyle = "#7df9ff"; ctx.fillStyle = "rgba(10,20,60,.85)"; ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(0, -6, 4.2, 0, 6.283); ctx.fill(); ctx.stroke();       // helmet
  ctx.beginPath(); ctx.rect(-3.6, -1.6, 7.2, 8); ctx.fill(); ctx.stroke();         // body
  ctx.beginPath(); ctx.moveTo(-3.6, 0); ctx.lineTo(-7, 4); ctx.moveTo(3.6, 0); ctx.lineTo(7, -2); // arms
  ctx.moveTo(-1.8, 6.4); ctx.lineTo(-3, 11); ctx.moveTo(1.8, 6.4); ctx.lineTo(3.6, 10.5); ctx.stroke(); // legs
  ctx.fillStyle = "#7df9ff"; ctx.fillRect(-2, -7, 4, 2.2);                          // visor
  ctx.restore();
  const sx = W - 60 + Math.cos(fx.clock * 0.25) * 12, sy = 46 + Math.sin(fx.clock * 0.35) * 5;
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(0.5 + Math.sin(fx.clock * 0.3) * 0.15);
  ctx.globalAlpha = 0.8; ctx.fillStyle = "#1c3d8f"; ctx.strokeStyle = "#ffd24a"; ctx.lineWidth = 0.9;
  ctx.fillRect(-12, -2.6, 8, 5.2); ctx.strokeRect(-12, -2.6, 8, 5.2);
  ctx.fillRect(4, -2.6, 8, 5.2); ctx.strokeRect(4, -2.6, 8, 5.2);
  ctx.fillStyle = "#cfd8ee"; ctx.fillRect(-3, -3.4, 6, 6.8);
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawMultiplier(ctx: CanvasRenderingContext2D, fx: Fx) {
  const cx = W / 2 + 10, cy = H * 0.42;
  const crashed = fx.phase === "crashed";
  const col = crashed ? "#ff5a2a" : fx.phase === "idle" ? "#8fa6d8" : multColor(fx.mult);
  const pulse = fx.phase === "flying" ? 1 + 0.025 * Math.sin(fx.clock * 7) : 1;
  const text = fx.mult.toFixed(2) + "x";
  ctx.save(); ctx.translate(cx, cy); ctx.scale(pulse, pulse);
  ctx.font = "800 50px ui-monospace, Menlo, Consolas, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.strokeStyle = col; ctx.globalAlpha = 0.16; ctx.lineWidth = 16; ctx.strokeText(text, 0, 0); // glow halo
  ctx.globalAlpha = 0.3; ctx.lineWidth = 8; ctx.strokeText(text, 0, 0);
  ctx.globalAlpha = 1; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.lineWidth = 4; ctx.strokeText(text, 0, 0);
  ctx.fillStyle = col; ctx.fillText(text, 0, 0);
  ctx.restore();
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "center";
  let sub = "", subCol = "#cfe3ff";
  if (fx.phase === "idle") sub = fx.labels.ready;
  else if (crashed) { sub = fx.labels.crashed; subCol = "#ff5a2a"; }
  else if (fx.phase === "cashed") { sub = fx.note || fx.labels.cashed; subCol = "#39ff88"; }
  if (sub) {
    const age = Math.min(1, (fx.clock - fx.phaseAt) * 5);
    ctx.save(); ctx.translate(cx, cy + 40); ctx.scale(0.6 + 0.4 * age, 0.6 + 0.4 * age);
    ctx.font = "800 17px system-ui, sans-serif"; ctx.globalAlpha = age;
    ctx.strokeStyle = "rgba(0,0,0,.65)"; ctx.lineWidth = 4; ctx.strokeText(sub, 0, 0);
    ctx.fillStyle = subCol; ctx.fillText(sub, 0, 0);
    ctx.restore();
  }
}
