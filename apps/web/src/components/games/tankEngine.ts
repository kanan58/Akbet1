// Tank arcade engine: pure TypeScript (no DOM). Positions are in tiles. It never touches coins: the wagered round is
// decided by the server; this drives the free-play arcade ("play") and the battlefield animation of a paid round ("show").
export type Cell = "." | "B" | "C" | "S" | "F" | "W" | "E" | "K"; // C = cracked brick, K = skull hazard
type Rect = [Cell, number, number, number, number];
// [tile, row, col, height, width] for the LEFT half; mirrored to the right. Row 0 (spawn) and rows 11-12 (base) stay clear.
const LAYOUTS: Rect[][] = [
  [["B", 2, 1, 3, 2], ["B", 2, 4, 2, 1], ["B", 6, 2, 2, 2], ["B", 7, 5, 1, 3]],
  [["B", 2, 1, 2, 2], ["B", 5, 0, 1, 3], ["S", 5, 4, 1, 1], ["B", 8, 2, 2, 2], ["B", 7, 5, 2, 1]],
  [["S", 2, 2, 1, 3], ["B", 3, 1, 2, 1], ["S", 6, 1, 1, 2], ["B", 7, 3, 2, 2], ["S", 9, 5, 1, 2]],
  [["F", 1, 1, 3, 3], ["B", 5, 2, 2, 2], ["F", 7, 0, 2, 3], ["B", 8, 4, 2, 1], ["S", 4, 5, 1, 1]],
  [["W", 4, 0, 2, 4], ["B", 2, 2, 1, 2], ["W", 7, 2, 1, 3], ["B", 9, 1, 1, 2], ["S", 6, 5, 1, 1]],
  [["B", 1, 1, 2, 1], ["S", 3, 3, 2, 1], ["W", 5, 1, 1, 3], ["F", 7, 2, 2, 3], ["B", 9, 0, 1, 3], ["B", 9, 5, 1, 1]],
  [["W", 2, 0, 2, 2], ["S", 2, 3, 1, 2], ["F", 4, 1, 2, 2], ["B", 6, 3, 2, 1], ["B", 8, 0, 1, 4], ["S", 8, 5, 1, 1]],
  [["S", 1, 2, 2, 1], ["B", 3, 0, 1, 3], ["W", 4, 4, 3, 1], ["F", 6, 1, 2, 2], ["B", 8, 2, 2, 2], ["S", 10, 0, 1, 2]],
  [["B", 1, 1, 3, 1], ["B", 1, 3, 1, 3], ["S", 4, 2, 2, 2], ["W", 7, 0, 1, 2], ["F", 7, 3, 2, 3], ["B", 9, 1, 1, 4]],
  [["S", 1, 1, 1, 4], ["W", 3, 0, 1, 3], ["B", 3, 4, 2, 1], ["F", 5, 1, 2, 3], ["S", 7, 2, 1, 2], ["B", 8, 4, 2, 2], ["W", 9, 0, 1, 2]],
  [["W", 1, 2, 2, 2], ["B", 2, 0, 3, 1], ["S", 4, 3, 1, 3], ["F", 5, 0, 2, 2], ["B", 7, 2, 2, 1], ["W", 8, 4, 2, 1], ["S", 9, 1, 1, 2]],
  [["S", 1, 0, 1, 2], ["B", 2, 3, 2, 2], ["W", 4, 1, 1, 4], ["S", 5, 5, 2, 1], ["F", 6, 0, 2, 3], ["B", 8, 1, 2, 2], ["S", 9, 4, 1, 2]],
  [["B", 1, 1, 2, 2], ["S", 1, 4, 2, 1], ["W", 3, 2, 1, 3], ["F", 4, 0, 2, 2], ["B", 5, 4, 2, 2], ["S", 7, 1, 1, 2], ["W", 8, 3, 1, 3], ["B", 9, 0, 1, 2]],
  [["S", 1, 2, 1, 3], ["W", 2, 0, 2, 2], ["B", 2, 3, 2, 1], ["S", 4, 4, 1, 2], ["F", 5, 0, 2, 3], ["W", 7, 2, 1, 3], ["B", 8, 0, 2, 2], ["S", 8, 4, 2, 1]],
  [["S", 1, 1, 2, 2], ["S", 1, 4, 1, 2], ["W", 3, 0, 1, 3], ["B", 3, 3, 2, 2], ["F", 5, 1, 2, 2], ["S", 6, 4, 2, 1], ["W", 8, 1, 1, 4], ["B", 9, 0, 2, 2], ["S", 9, 4, 1, 2]],
];

export const N = 13;
export const STAGES = LAYOUTS.length;
export const START_LIVES = 3;
const MAX_LIVES = 9;
const HOME = { x: 4, y: 12 };
const SPAWNS = [0, 6, 12];
const BASE_WALL = [[11, 5], [11, 6], [11, 7], [12, 5], [12, 7]] as const; // [row, col]

export function buildGrid(stage: number): Cell[][] {
  const g: Cell[][] = Array.from({ length: N }, () => Array<Cell>(N).fill("."));
  for (const [c, r, col, h, w] of LAYOUTS[stage - 1] ?? LAYOUTS[0]!) {
    for (let y = r; y < r + h; y++) for (let x = col; x < col + w; x++) {
      if (y < 1 || y > 10) continue;
      g[y]![x] = c;
      g[y]![N - 1 - x] = c;
    }
  }
  for (const [y, x] of BASE_WALL) g[y]![x] = "B";
  g[12]![6] = "E";
  // skulls: 2 on early stages up to 4, on free tiles in the middle rows
  const want = Math.min(4, 2 + Math.floor(stage / 6));
  let placed = 0;
  for (let i = 0; i < 200 && placed < want; i++) {
    const x = (stage * 5 + i * 7) % N, y = 3 + ((stage * 3 + i * 4) % 7);
    if (g[y]![x] === ".") { g[y]![x] = "K"; placed++; }
  }
  return g;
}

export const enemiesFor = (stage: number) => Math.min(20, 3 + Math.ceil(stage * 1.2));

export type Tier = 1 | 2 | 3;
export type Dir = 0 | 1 | 2 | 3; // up, right, down, left
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
export const TIERS = {
  1: { speed: 2.9, shot: 6, reload: 1.9, score: 100 },
  2: { speed: 2.5, shot: 8.5, reload: 1.5, score: 250 },
  3: { speed: 1.6, shot: 7.5, reload: 1.7, score: 500 },
} as const;

export type PowerKind = "shield" | "rapid" | "freeze" | "grenade" | "fortify" | "life";
export const POWERS: PowerKind[] = ["shield", "rapid", "freeze", "grenade", "fortify", "life"];

export interface Tank { id: number; x: number; y: number; d: Dir; tier: Tier; hp: number; reload: number; hit: number; muzzle: number; spawn: number; turn: number; carrier: boolean; moved: number }
export interface Shot { x: number; y: number; d: Dir; v: number; mine: boolean; dead?: boolean }
export interface Item { x: number; y: number; kind: PowerKind | "bones"; life: number }
export type GameEvent =
  | { t: "shoot" | "steel" | "power" | "life" | "bones" | "clear" | "over" | "bomb" }
  | { t: "brick"; x: number; y: number; broke: boolean }
  | { t: "hit"; x: number; y: number }
  | { t: "boom"; x: number; y: number; big: boolean }
  | { t: "score"; x: number; y: number; points: number; combo: number };

export interface Game {
  mode: "show" | "play";
  stage: number;
  grid: Cell[][];
  me: Tank;
  alive: boolean;
  foes: Tank[];
  shots: Shot[];
  items: Item[];
  queue: Tier[];
  lives: number;
  score: number;
  combo: number;
  comboT: number;
  bestCombo: number;
  kills: [number, number, number];
  bombs: number;
  shield: number;
  rapid: number;
  freeze: number;
  fortify: number;
  spawnT: number;
  respawnT: number;
  endT: number;
  status: "play" | "cleared" | "over";
  time: number;
  nextId: number;
  events: GameEvent[];
  rand: () => number;
}

function tank(id: number, x: number, y: number, d: Dir, tier: Tier): Tank {
  return { id, x, y, d, tier, hp: tier, reload: 0.6, hit: 0, muzzle: 0, spawn: 0, turn: 0, carrier: false, moved: 0 };
}

/** The stage's wave: every tier appears; heavier tanks become more common on later stages. */
export function wave(stage: number): Tier[] {
  const n = enemiesFor(stage);
  const heavy = Math.max(1, Math.floor((n * stage) / 45));
  const mid = Math.max(1, Math.floor(n * (0.22 + stage * 0.012)));
  const list: Tier[] = Array.from({ length: n }, () => 1 as Tier);
  for (let i = 0; i < mid; i++) list[(1 + i * 3) % n] = 2;
  let left = heavy;
  for (let i = n - 1; i >= 0 && left > 0; i--) if (list[i] === 1) { list[i] = 3; left--; }
  return list;
}

export function newGame(stage: number, mode: "show" | "play", rand: () => number = Math.random, carry?: { lives: number; score: number; bombs: number }): Game {
  const g: Game = {
    mode, stage, grid: buildGrid(stage), me: tank(0, HOME.x, HOME.y, 0, 1), alive: true, foes: [], shots: [], items: [],
    queue: wave(stage), lives: carry?.lives ?? START_LIVES, score: carry?.score ?? 0, combo: 0, comboT: 0, bestCombo: 0,
    kills: [0, 0, 0], bombs: carry?.bombs ?? 0, shield: mode === "play" ? 3 : 0, rapid: 0, freeze: 0, fortify: 0,
    spawnT: 0, respawnT: 0, endT: 0, status: "play", time: 0, nextId: 1, events: [], rand,
  };
  if (mode === "show") {
    const shown: Tier[] = [1, 2, 3, 1];
    g.foes = shown.map((t, i) => tank(g.nextId++, [0, 6, 12, 3][i]!, 0, 2, t));
    g.queue = [];
  }
  return g;
}

const solid = (c: Cell) => c === "B" || c === "C" || c === "S" || c === "W" || c === "E";
const overlap = (ax: number, ay: number, bx: number, by: number, size = 0.95) => Math.abs(ax - bx) < size && Math.abs(ay - by) < size;

function fits(g: Game, t: Tank, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x > N - 1 || y > N - 1) return false;
  for (let ty = Math.floor(y + 0.02); ty <= Math.floor(y + 0.98); ty++)
    for (let tx = Math.floor(x + 0.02); tx <= Math.floor(x + 0.98); tx++)
      if (solid(g.grid[ty]![tx]!)) return false;
  const others = t === g.me ? g.foes : g.alive ? [g.me, ...g.foes] : g.foes;
  for (const o of others) {
    if (o === t || o.spawn > 0) continue;
    // block only moves that bring two tanks closer, so overlapping tanks can always separate
    if (overlap(x, y, o.x, o.y, 0.9) && Math.abs(x - o.x) + Math.abs(y - o.y) < Math.abs(t.x - o.x) + Math.abs(t.y - o.y)) return false;
  }
  return true;
}

/** Move `t` in direction d. Turning snaps the other axis to a tile lane, so one-tile gaps are easy to enter. */
export function drive(g: Game, t: Tank, d: Dir, dist: number): boolean {
  if (t.d !== d && t.d % 2 !== d % 2) {
    if (d % 2 === 0) { const x = Math.round(t.x); if (fits(g, t, x, t.y)) t.x = x; }
    else { const y = Math.round(t.y); if (fits(g, t, t.x, y)) t.y = y; }
  }
  t.d = d;
  const nx = Math.min(N - 1, Math.max(0, t.x + DX[d]! * dist)), ny = Math.min(N - 1, Math.max(0, t.y + DY[d]! * dist));
  if ((nx === t.x && ny === t.y) || !fits(g, t, nx, ny)) return false;
  t.x = nx;
  t.y = ny;
  t.moved += dist;
  return true;
}

export function fire(g: Game, t: Tank = g.me): boolean {
  const mine = t === g.me;
  if (g.status !== "play" || (mine && !g.alive) || t.reload > 0) return false;
  const max = mine && g.rapid > 0 ? 2 : 1;
  if (mine && g.shots.filter((s) => s.mine).length >= max) return false;
  const v = mine ? (g.rapid > 0 ? 13 : 9) : TIERS[t.tier].shot;
  g.shots.push({ x: t.x + 0.5 + DX[t.d]! * 0.5, y: t.y + 0.5 + DY[t.d]! * 0.5, d: t.d, v, mine });
  t.reload = mine ? (g.rapid > 0 ? 0.16 : 0.34) : TIERS[t.tier].reload * (0.7 + g.rand() * 0.8);
  t.muzzle = 0.1;
  if (mine) g.events.push({ t: "shoot" });
  return true;
}

function freeTile(g: Game): { x: number; y: number } {
  for (let i = 0; i < 60; i++) {
    const x = Math.floor(g.rand() * N), y = 2 + Math.floor(g.rand() * 9);
    if (g.grid[y]![x] === "." && !g.items.some((it) => it.x === x && it.y === y)) return { x, y };
  }
  return { x: HOME.x, y: HOME.y };
}

function award(g: Game, f: Tank) {
  g.combo = g.comboT > 0 ? g.combo + 1 : 1;
  g.comboT = 3.5;
  g.bestCombo = Math.max(g.bestCombo, g.combo);
  const points = TIERS[f.tier].score * Math.min(5, g.combo);
  g.score += points;
  g.kills[f.tier - 1]!++;
  g.events.push({ t: "score", x: f.x, y: f.y, points, combo: g.combo });
}

function kill(g: Game, f: Tank) {
  g.foes = g.foes.filter((o) => o !== f);
  g.events.push({ t: "boom", x: f.x, y: f.y, big: f.tier === 3 });
  if (g.mode !== "play") return;
  award(g, f);
  if (f.carrier) {
    const at = freeTile(g);
    g.items.push({ ...at, kind: POWERS[Math.floor(g.rand() * POWERS.length)]!, life: 14 });
  } else if (f.tier === 3 || g.rand() < 0.35) {
    g.items.push({ x: Math.round(f.x), y: Math.round(f.y), kind: "bones", life: 8 });
  }
}

/** One hit on an enemy: 1, 2 or 3 of these destroy a light, medium or heavy tank. */
export function damage(g: Game, f: Tank) {
  f.hp--;
  f.hit = 0.25;
  if (f.hp <= 0) kill(g, f);
  else g.events.push({ t: "hit", x: f.x, y: f.y });
}

function loseLife(g: Game) {
  if (!g.alive || g.shield > 0) return;
  g.events.push({ t: "boom", x: g.me.x, y: g.me.y, big: true });
  g.alive = false;
  g.lives--;
  g.rapid = 0;
  g.combo = 0;
  g.comboT = 0;
  if (g.lives <= 0) end(g, "over");
  else g.respawnT = 1.2;
}

function end(g: Game, status: "cleared" | "over") {
  if (g.status !== "play") return;
  g.status = status;
  g.events.push({ t: status === "over" ? "over" : "clear" });
}

export function bomb(g: Game): boolean {
  if (g.mode !== "play" || g.status !== "play" || g.bombs <= 0) return false;
  g.bombs--;
  g.events.push({ t: "bomb" });
  for (const f of g.foes.filter((o) => o.spawn <= 0)) kill(g, f);
  return true;
}

function setBaseWall(g: Game, c: Cell) {
  for (const [y, x] of BASE_WALL) g.grid[y]![x] = c;
}

export function take(g: Game, kind: PowerKind | "bones") {
  if (kind === "bones") { g.score += 200; g.events.push({ t: "bones" }); return; }
  if (kind === "shield") g.shield = 9;
  else if (kind === "rapid") g.rapid = 15;
  else if (kind === "freeze") g.freeze = 6;
  else if (kind === "grenade") g.bombs = Math.min(3, g.bombs + 1);
  else if (kind === "fortify") { g.fortify = 14; setBaseWall(g, "S"); }
  else g.lives = Math.min(MAX_LIVES, g.lives + 1);
  g.events.push({ t: kind === "life" ? "life" : "power" });
}

function hitTile(g: Game, s: Shot): boolean {
  const x = Math.floor(s.x), y = Math.floor(s.y);
  const c = g.grid[y]![x]!;
  if (c === "B") { g.grid[y]![x] = "C"; g.events.push({ t: "brick", x, y, broke: false }); return true; }
  if (c === "C") { g.grid[y]![x] = "."; g.events.push({ t: "brick", x, y, broke: true }); return true; }
  if (c === "S") { g.events.push({ t: "steel" }); return true; }
  if (c === "K" && s.mine) { g.grid[y]![x] = "."; if (g.mode === "play") g.score += 100; g.events.push({ t: "bones" }); return true; }
  if (c === "E") {
    if (g.mode === "play") { g.events.push({ t: "boom", x, y, big: true }); end(g, "over"); }
    return true;
  }
  return false;
}

function moveShots(g: Game, dt: number) {
  for (const s of g.shots) {
    let left = s.v * dt;
    while (left > 0 && !s.dead) {
      const step = Math.min(0.2, left);
      left -= step;
      s.x += DX[s.d]! * step;
      s.y += DY[s.d]! * step;
      if (s.x < 0 || s.y < 0 || s.x >= N || s.y >= N || hitTile(g, s)) { s.dead = true; break; }
      const other = g.shots.find((o) => !o.dead && o.mine !== s.mine && Math.abs(o.x - s.x) < 0.3 && Math.abs(o.y - s.y) < 0.3);
      if (other) { other.dead = s.dead = true; break; }
      if (s.mine) {
        const f = g.foes.find((o) => o.spawn <= 0 && overlap(s.x - 0.5, s.y - 0.5, o.x, o.y, 0.55));
        if (f) { s.dead = true; if (g.mode === "play") damage(g, f); }
      } else if (g.alive && overlap(s.x - 0.5, s.y - 0.5, g.me.x, g.me.y, 0.55)) {
        s.dead = true;
        loseLife(g);
      }
    }
  }
  g.shots = g.shots.filter((s) => !s.dead);
}

function moveFoes(g: Game, dt: number) {
  for (const f of g.foes) {
    f.hit = Math.max(0, f.hit - dt);
    f.muzzle = Math.max(0, f.muzzle - dt);
    if (f.spawn > 0) { f.spawn -= dt; continue; }
    if (g.freeze > 0) continue;
    f.reload = Math.max(0, f.reload - dt);
    f.turn -= dt;
    const speed = TIERS[f.tier].speed * (g.mode === "show" ? 0.45 : 1);
    if (f.turn <= 0 || !drive(g, f, f.d, speed * dt)) {
      const r = g.rand();
      const toward: Dir = r < 0.35 ? 2 : r < 0.5 ? (f.x < 6 ? 1 : 3) : (Math.floor(g.rand() * 4) as Dir);
      drive(g, f, toward, speed * dt);
      f.turn = 0.4 + g.rand() * 1.4;
    }
    if (g.mode === "play" && f.reload <= 0) {
      const aimed = (Math.abs(g.me.x - f.x) < 0.5 && (g.me.y > f.y ? f.d === 2 : f.d === 0)) || (Math.abs(g.me.y - f.y) < 0.5 && (g.me.x > f.x ? f.d === 1 : f.d === 3));
      if (aimed || g.rand() < dt * 1.4) fire(g, f);
    }
  }
}

function spawn(g: Game, dt: number) {
  g.spawnT -= dt;
  if (g.spawnT > 0 || !g.queue.length || g.foes.length >= 4) return;
  // rotate through the three spawn points and skip any that is occupied
  const at = SPAWNS.map((_, i) => SPAWNS[(i + g.nextId) % SPAWNS.length]!).find((x) => !g.foes.some((f) => overlap(x, 0, f.x, f.y, 1)));
  if (at === undefined) return;
  const f = tank(g.nextId, at, 0, 2, g.queue.shift()!);
  f.spawn = 0.8;
  f.carrier = g.nextId % 4 === 0;
  g.nextId++;
  g.foes.push(f);
  g.spawnT = 1.8;
}

/** Advance the battlefield by dt seconds. `held` is the direction the player is steering (or null). */
export function update(g: Game, dt: number, held: Dir | null, power = 1) {
  g.time += dt;
  g.me.reload = Math.max(0, g.me.reload - dt);
  g.me.muzzle = Math.max(0, g.me.muzzle - dt);
  if (g.status !== "play") { g.endT += dt; return; }
  if (g.alive && held !== null) drive(g, g.me, held, 3.6 * dt * power);
  moveFoes(g, dt);
  moveShots(g, dt);
  if (g.mode !== "play") return;

  g.shield = Math.max(0, g.shield - dt);
  g.rapid = Math.max(0, g.rapid - dt);
  g.freeze = Math.max(0, g.freeze - dt);
  if (g.fortify > 0) { g.fortify -= dt; if (g.fortify <= 0) setBaseWall(g, "B"); }
  g.comboT = Math.max(0, g.comboT - dt);
  if (g.comboT === 0) g.combo = 0;

  if (!g.alive && g.status === "play") {
    g.respawnT -= dt;
    if (g.respawnT <= 0) { g.alive = true; g.me = tank(0, HOME.x, HOME.y, 0, 1); g.shield = 3; }
  }
  if (g.alive) {
    const tx = Math.round(g.me.x), ty = Math.round(g.me.y);
    if (g.grid[ty]![tx] === "K") {
      // a skull costs a life; a shield just crushes it
      g.grid[ty]![tx] = ".";
      if (g.shield > 0) g.events.push({ t: "bones" });
      else loseLife(g);
    }
  }
  g.items = g.items.filter((it) => {
    it.life -= dt;
    if (g.alive && overlap(g.me.x, g.me.y, it.x, it.y, 0.75)) { take(g, it.kind); return false; }
    return it.life > 0;
  });
  spawn(g, dt);
  if (!g.queue.length && !g.foes.length) end(g, "cleared");
}
