"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { GameProps, TankLadderRow, TankResult, TankRoundView } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import { api, API_CONFIGURED } from "../../lib/firebase";
import "./zx.css";
import "./tank.css";

// Tank: a light canvas battlefield (no images, no engine). WHAT HAPPENS IN A ROUND IS DECIDED ONLY BY THE SERVER: every
// "Fire" asks the server to play the next stage (fixed, published odds, rolled from the round's committed seed).
// Moving and aiming the tank is for show and never changes the odds; the screen says so. The canvas is 208 x 208 px,
// drawn at ~15 fps (4 fps with reduced motion / data saver), so it also runs on 2G / EDGE phones.

const TEXT = {
  en: {
    start: "Start battle", fire: "FIRE", cashout: "CASH OUT", stage: "Stage", enemies: "Enemies", mult: "Multiplier", cash: "Cash-out value", next: "Next stage",
    survive: "survive", pays: "pays", hint: "Press FIRE to attack the next stage. After stage 1 you can cash out at any time.",
    note: "The server decides every stage with the odds shown. Moving and aiming your tank is for show only.",
    stageClear: "STAGE CLEAR", lost: "TANK DESTROYED", wonCash: "CASHED OUT", wonAll: "ALL 15 STAGES CLEARED", wonCap: "MAX WIN REACHED", gameOver: "GAME OVER",
    round: "Round", commit: "Seed hash (fixed before you play)", verify: "After the round, use Verify below to check the draw.", dpad: "Move", pick: "Preview stage",
    resultLost: "Lost this round", resultWon: "Round won", cleared: "Stages cleared", bet: "Bet",
  },
  am: {
    start: "ጦርነት ጀምር", fire: "ተኩስ", cashout: "ገንዘብ ተቀበል", stage: "ደረጃ", enemies: "ጠላቶች", mult: "ብዜት", cash: "የሚቀበሉት", next: "ቀጣይ ደረጃ",
    survive: "የመትረፍ ዕድል", pays: "ይከፍላል", hint: "ቀጣዩን ደረጃ ለመሞከር ተኩስ ይጫኑ። ከመጀመሪያው ደረጃ በኋላ በማንኛውም ጊዜ መቀበል ይችላሉ።",
    note: "እያንዳንዱን ደረጃ ሰርቨሩ በሚታየው ዕድል ይወስናል። ታንኩን ማንቀሳቀስና ማነጣጠር ለማሳያ ብቻ ነው።",
    stageClear: "ደረጃ ተጠናቀቀ", lost: "ታንክዎ ወድሟል", wonCash: "ተቀብለዋል", wonAll: "ሁሉም 15 ደረጃዎች ተጠናቀዋል", wonCap: "ከፍተኛ ሽልማት ደርሷል", gameOver: "ጨዋታ አልቋል",
    round: "ዙር", commit: "የዘር ሃሽ (ከመጫወት በፊት የተወሰነ)", verify: "ከዙሩ በኋላ ከታች «ማረጋገጥ»ን ተጠቅመው ይፈትሹ።", dpad: "ንቀሳቀስ", pick: "ደረጃ ቅድመ እይታ",
    resultLost: "ዙሩን ተሸንፈዋል", resultWon: "ዙሩን አሸንፈዋል", cleared: "የተጠናቀቁ ደረጃዎች", bet: "ውርርድ",
  },
};

// ---------------- the 15 stage layouts ----------------
// 13 x 13 tiles. B brick, S steel, F forest (drive through, hides tanks), W water (blocks), E eagle (your base, bottom centre).
// Each rect is [tile, row, col, height, width] for the LEFT half; it is mirrored to the right half. Row 0 (enemy spawn) and rows 11-12 (your base) stay clear.
type Cell = "." | "B" | "S" | "F" | "W" | "E";
type Rect = [Cell, number, number, number, number];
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
const N = 13;
const TS = 16;
const PX = N * TS;
const gridCache = new Map<number, Cell[][]>();
function buildGrid(stage: number): Cell[][] {
  const hit = gridCache.get(stage);
  if (hit) return hit;
  const g: Cell[][] = Array.from({ length: N }, () => Array<Cell>(N).fill("."));
  for (const [c, r, col, h, w] of LAYOUTS[stage - 1] ?? LAYOUTS[0]!) {
    for (let y = r; y < r + h; y++) for (let x = col; x < col + w; x++) { if (y < 1 || y > 10) continue; g[y]![x] = c; g[y]![N - 1 - x] = c; }
  }
  for (const [y, x] of [[11, 5], [11, 6], [11, 7], [12, 5], [12, 7]] as const) g[y]![x] = "B"; // the base: eagle inside a brick wall
  g[12]![6] = "E";
  gridCache.set(stage, g);
  return g;
}
const enemiesFor = (stage: number) => Math.min(20, 3 + Math.ceil(stage * 1.2));

// ---------------- tiny simulation (visual only) ----------------
type Dir = 0 | 1 | 2 | 3; // up, right, down, left
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
interface Tank { x: number; y: number; d: Dir }
interface Shot { x: number; y: number; d: Dir }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; c: string }
interface Sim { grid: Cell[][]; me: Tank; foes: Tank[]; shots: Shot[]; sparks: Spark[]; flash: number; tick: number; hideMe: boolean }
const walkable = (g: Cell[][], x: number, y: number) => x >= 0 && y >= 0 && x < N && y < N && (g[y]![x] === "." || g[y]![x] === "F");
const FOE_SPAWNS: ReadonlyArray<readonly [number, number]> = [[0, 0], [6, 0], [12, 0], [3, 0]];
function newSim(stage: number): Sim {
  const foes: Tank[] = FOE_SPAWNS.slice(0, Math.min(4, enemiesFor(stage))).map(([x, y]) => ({ x, y, d: 2 as Dir }));
  return { grid: buildGrid(stage), me: { x: 4, y: 12, d: 0 }, foes, shots: [], sparks: [], flash: 0, tick: 0, hideMe: false };
}
function burst(s: Sim, tx: number, ty: number, colors: string[], n: number) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 0.05 + Math.random() * 0.25;
    s.sparks.push({ x: tx + 0.5, y: ty + 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 10 + Math.floor(Math.random() * 10), c: colors[i % colors.length]! });
  }
}
function update(s: Sim, still: boolean) {
  s.tick++;
  if (s.flash > 0) s.flash--;
  for (const sp of s.sparks) { sp.x += sp.vx; sp.y += sp.vy; sp.life--; }
  s.sparks = s.sparks.filter((p) => p.life > 0);
  if (still) return;
  s.shots = s.shots.filter((b) => {
    b.x += DX[b.d]!; b.y += DY[b.d]!;
    if (b.x < 0 || b.y < 0 || b.x >= N || b.y >= N) return false;
    const c = s.grid[b.y]![b.x]!;
    if (c === "B" || c === "S" || c === "E") { burst(s, b.x, b.y, ["#fcd34d", "#fb923c"], 4); return false; }
    return true;
  });
  if (s.tick % 7 === 0) { // enemies wander
    for (const f of s.foes) {
      const d = (Math.random() < 0.45 ? 2 : Math.floor(Math.random() * 4)) as Dir;
      const nx = f.x + DX[d]!, ny = f.y + DY[d]!;
      f.d = d;
      if (walkable(s.grid, nx, ny) && !(nx === s.me.x && ny === s.me.y) && !s.foes.some((o) => o !== f && o.x === nx && o.y === ny)) { f.x = nx; f.y = ny; }
    }
  }
}
function tankSprite(ctx: CanvasRenderingContext2D, t: Tank, body: string, dark: string) {
  const x = t.x * TS, y = t.y * TS;
  ctx.fillStyle = dark; // tracks
  if (t.d % 2 === 0) { ctx.fillRect(x + 1, y + 1, 3, 14); ctx.fillRect(x + 12, y + 1, 3, 14); } else { ctx.fillRect(x + 1, y + 1, 14, 3); ctx.fillRect(x + 1, y + 12, 14, 3); }
  ctx.fillStyle = body; ctx.fillRect(x + 4, y + 4, 8, 8);
  ctx.fillStyle = dark; // barrel
  if (t.d === 0) ctx.fillRect(x + 7, y, 2, 8); else if (t.d === 2) ctx.fillRect(x + 7, y + 8, 2, 8); else if (t.d === 1) ctx.fillRect(x + 8, y + 7, 8, 2); else ctx.fillRect(x, y + 7, 8, 2);
}
function draw(ctx: CanvasRenderingContext2D, s: Sim) {
  ctx.fillStyle = "#0b0f17"; ctx.fillRect(0, 0, PX, PX);
  const wave = (s.tick >> 3) & 1;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = s.grid[y]![x]!, px = x * TS, py = y * TS;
    if (c === "B") { ctx.fillStyle = "#b4532a"; ctx.fillRect(px, py, TS, TS); ctx.fillStyle = "#6e2f14"; ctx.fillRect(px, py + 5, TS, 1); ctx.fillRect(px, py + 10, TS, 1); ctx.fillRect(px + 7, py, 1, 5); ctx.fillRect(px + 3, py + 5, 1, 5); ctx.fillRect(px + 11, py + 5, 1, 5); ctx.fillRect(px + 7, py + 10, 1, 6); }
    else if (c === "S") { ctx.fillStyle = "#9aa4af"; ctx.fillRect(px, py, TS, TS); ctx.fillStyle = "#6b7684"; ctx.fillRect(px + 3, py + 3, 10, 10); ctx.fillStyle = "#d5dbe1"; ctx.fillRect(px + 3, py + 3, 10, 2); }
    else if (c === "W") { ctx.fillStyle = "#1d5fc4"; ctx.fillRect(px, py, TS, TS); ctx.fillStyle = "#5b9bf0"; ctx.fillRect(px + (wave ? 2 : 6), py + 4, 6, 1); ctx.fillRect(px + (wave ? 7 : 3), py + 10, 6, 1); }
    else if (c === "E") { ctx.fillStyle = "#e5c07b"; ctx.fillRect(px + 3, py + 6, 10, 7); ctx.fillRect(px + 6, py + 2, 4, 5); ctx.fillStyle = "#8a5a14"; ctx.fillRect(px + 7, py + 3, 2, 2); ctx.fillRect(px + 2, py + 5, 3, 3); ctx.fillRect(px + 11, py + 5, 3, 3); }
  }
  for (const f of s.foes) tankSprite(ctx, f, "#e4e7eb", "#8f1d1d");
  if (!s.hideMe) tankSprite(ctx, s.me, "#f5c542", "#7a5a00");
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (s.grid[y]![x] === "F") { // forest is drawn over the tanks
    ctx.fillStyle = "rgba(34,120,52,.82)"; ctx.fillRect(x * TS, y * TS, TS, TS); ctx.fillStyle = "rgba(20,80,36,.9)"; ctx.fillRect(x * TS + 2, y * TS + 2, 3, 3); ctx.fillRect(x * TS + 9, y * TS + 6, 3, 3); ctx.fillRect(x * TS + 4, y * TS + 11, 3, 3);
  }
  ctx.fillStyle = "#fde047";
  for (const b of s.shots) ctx.fillRect(b.x * TS + 6, b.y * TS + 6, 4, 4);
  for (const p of s.sparks) { ctx.globalAlpha = Math.min(1, p.life / 8); ctx.fillStyle = p.c; ctx.fillRect(p.x * TS, p.y * TS, 3, 3); }
  ctx.globalAlpha = 1;
  if (s.flash > 0) { ctx.fillStyle = `rgba(255,255,255,${s.flash / 12})`; ctx.fillRect(0, 0, PX, PX); }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Phase = "idle" | "ready" | "firing" | "over";
type Banner = { kind: "win" | "lose" | "clear"; text: string; sub?: string } | null;
type Server = TankRoundView | TankResult;

interface TankProps extends Omit<GameProps, "runBet"> {
  round: TankRoundView | null;                 // the open round from the server, or null
  onStart: () => Promise<Server | undefined>;
  onAdvance: () => Promise<Server | undefined>;
  onCashout: () => Promise<Server | undefined>;
}

export default function TankGame({ amount, busy, disabled, lang, lastOut, round, onStart, onAdvance, onCashout }: TankProps) {
  const s = TEXT[lang];
  const { muted, toggle, play } = useSfx();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sim = useRef<Sim>(newSim(1));
  const stillRef = useRef(false);
  const alive = useRef(true);
  const [phase, setPhase] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const setPh = useCallback((p: Phase) => { phaseRef.current = p; setPhase(p); }, []);
  const [viewStage, setViewStage] = useState(1);
  const [foes, setFoes] = useState(enemiesFor(1));
  const [banner, setBanner] = useState<Banner>(null);
  const [ladder, setLadder] = useState<TankLadderRow[]>([]);

  const showStage = useCallback((stage: number) => {
    sim.current = newSim(stage);
    setViewStage(stage);
    setFoes(enemiesFor(stage));
  }, []);

  // canvas loop: ~15 fps, 4 fps when the player asked for less motion / has data saver on, nothing while the tab is hidden
  useEffect(() => {
    alive.current = true;
    stillRef.current = calm();
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    draw(ctx, sim.current);
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      update(sim.current, stillRef.current);
      draw(ctx, sim.current);
    }, stillRef.current ? 250 : 66);
    return () => { alive.current = false; clearInterval(id); };
  }, []);

  // the stage table (survive chance and multiplier per stage) comes from the server, once
  useEffect(() => {
    if (!API_CONFIGURED) return;
    api("/games/tank/config").then((c: any) => { if (alive.current && Array.isArray(c?.ladder)) setLadder(c.ladder); }).catch(() => {});
  }, []);

  // reload / returning to the page with an open round: show the stage the tank is fighting
  useEffect(() => {
    if (round && phaseRef.current === "idle") { showStage(Math.min(round.stages, round.stage + 1)); setBanner(null); setPh("ready"); }
    if (!round && phaseRef.current === "ready") setPh("idle");
  }, [round]); // eslint-disable-line react-hooks/exhaustive-deps

  const explodeFoes = useCallback(async () => {
    const sm = sim.current;
    play("boom");
    for (const f of [...sm.foes]) {
      burst(sm, f.x, f.y, ["#fbbf24", "#f97316", "#ef4444", "#fff"], 14);
      sm.foes = sm.foes.filter((o) => o !== f);
      setFoes((n) => Math.max(0, n - 1));
      if (!stillRef.current) await sleep(110);
    }
    setFoes(0);
  }, [play]);

  const fin = (lastOut?.game === "tank" && lastOut.status && lastOut.status !== "open" ? lastOut : null) as TankResult | null;

  const startRound = async () => {
    if (disabled || busy || phaseRef.current === "firing") return;
    const r = await onStart();
    if (!r || r.status !== "open") return;
    showStage(1);
    setBanner(null);
    setPh("ready");
  };

  const fire = async () => {
    if (!round || phaseRef.current !== "ready" || busy || disabled) return;
    setPh("firing");
    if (!stillRef.current) sim.current.shots.push({ x: sim.current.me.x, y: sim.current.me.y, d: sim.current.me.d });
    play("tap"); buzz(15);
    const [r] = await Promise.all([onAdvance(), sleep(stillRef.current ? 0 : 500)]);
    if (!alive.current) return;
    if (!r) { setPh("ready"); return; } // the request failed: the hub shows the error and re-reads the round
    if (r.status === "open") {          // stage cleared, the round goes on
      await explodeFoes();
      play("gem", r.stage);
      setBanner({ kind: "clear", text: s.stageClear, sub: `${r.multiplier}x` });
      await sleep(stillRef.current ? 400 : 900);
      if (!alive.current) return;
      showStage(Math.min(r.stages, r.stage + 1));
      setBanner(null);
      setPh("ready");
    } else if (r.status === "lost") {   // the tank is destroyed
      const sm = sim.current;
      sm.hideMe = true; sm.flash = 12;
      burst(sm, sm.me.x, sm.me.y, ["#fbbf24", "#f97316", "#ef4444", "#fff"], 28);
      play("boom"); buzz([60, 40, 90]);
      await sleep(stillRef.current ? 300 : 900);
      play("lose");
      setBanner({ kind: "lose", text: s.lost, sub: s.gameOver });
      setPh("over");
    } else {                            // all 15 stages cleared, or the max win was reached: paid out by the server
      await explodeFoes();
      play("win");
      setBanner({ kind: "win", text: r.end === "cap" ? s.wonCap : s.wonAll, sub: `${r.multiplier}x · ${money(r.payout)}` });
      setPh("over");
    }
  };

  const cash = async () => {
    if (!round || !round.canCashout || phaseRef.current !== "ready" || busy || disabled) return;
    setPh("firing");
    const r = await onCashout();
    if (!alive.current) return;
    if (!r || r.status === "open") { setPh("ready"); return; }
    await explodeFoes();
    play("win"); buzz(30);
    setBanner({ kind: "win", text: s.wonCash, sub: `${r.multiplier}x · ${money(r.payout)}` });
    setPh("over");
  };

  // ---- move (for show) ----
  const step = useCallback((d: Dir) => {
    if (phaseRef.current === "firing") return;
    const sm = sim.current;
    sm.me.d = d;
    const nx = sm.me.x + DX[d]!, ny = sm.me.y + DY[d]!;
    if (walkable(sm.grid, nx, ny) && !sm.foes.some((f) => f.x === nx && f.y === ny)) { sm.me.x = nx; sm.me.y = ny; }
  }, []);
  const mover = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopMove = useCallback(() => { if (mover.current) { clearInterval(mover.current); mover.current = null; } }, []);
  const hold = (d: Dir) => (e: ReactPointerEvent) => { e.preventDefault(); stopMove(); step(d); mover.current = setInterval(() => step(d), 140); };
  useEffect(() => stopMove, [stopMove]);

  const fireRef = useRef(fire);
  fireRef.current = fire;
  useEffect(() => {
    const keys: Record<string, Dir> = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3, w: 0, d: 1, s: 2, a: 3, W: 0, D: 1, S: 2, A: 3 };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return; // typing the bet
      if (e.key in keys) { e.preventDefault(); step(keys[e.key]!); }
      else if (e.key === " " || e.key === "Enter") { if (phaseRef.current === "ready") { e.preventDefault(); void fireRef.current(); } }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  // ---- view ----
  const ready = !!round && phase === "ready" && !busy && !disabled;
  const done = round ? round.stage : fin ? fin.stages : 0;
  const cashValue = round ? floor2(round.bet * round.multiplier) : 0;
  const row = ladder[viewStage - 1];
  const peek = row ? `${s.stage} ${row.stage}: ${s.survive} ${row.surviveChance}% · ${s.pays} ${row.multiplier}x` : "";
  const next = round?.next;
  const pick = (n: number) => { if (!round && phase !== "firing") { showStage(n); setBanner(null); if (phase === "over") setPh("idle"); } };
  const rid = round?.roundId ?? fin?.roundId;
  const hash = round?.seedHash ?? (fin?.proof?.seedHash as string | undefined);

  return (
    <div className="zx">
      <div className="zx-head"><span className="zx-tag">Tank</span><SfxToggle muted={muted} onToggle={toggle} lang={lang} /></div>
      <div className="zx-panel">
        {round && (
          <div className="zx-bar" aria-live="polite">
            <div><div className="zx-k">{s.mult}</div><div key={round.multiplier} className={"zx-v " + (round.multiplier > 0 ? "em pop" : "dim")}>{round.multiplier > 0 ? `${round.multiplier}x` : "—"}</div></div>
            <div className="zx-right"><div className="zx-k">{s.cash}</div><div key={cashValue} className={"zx-v " + (round.canCashout ? "pop" : "dim")}>{round.canCashout ? money(cashValue) : "0.00"}</div></div>
            <div className="zx-sub"><span>{s.cleared}: <b>{round.stage}/{round.stages}</b></span><span>{s.bet}: <b>{money(round.bet)}</b></span></div>
          </div>
        )}
        {!round && fin && (
          <div className={"zx-banner " + (fin.status === "lost" ? "lose" : fin.status === "push" ? "push" : "win")} role="status">
            <span>{fin.status === "lost" ? s.resultLost : s.resultWon}{fin.status !== "lost" && typeof fin.multiplier === "number" && fin.multiplier > 0 && <small>{fin.multiplier}x</small>}</span>
            <span className="amt">{fin.status === "lost" ? "0.00" : money(Number(fin.payout ?? 0))}</span>
          </div>
        )}

        <div className="tk-info"><span>{s.stage} <b>{viewStage}/15</b></span><span>{s.enemies}: <b>{foes}</b></span></div>
        <div className="tk-field">
          <canvas ref={canvasRef} width={PX} height={PX} role="img" aria-label={`${s.stage} ${viewStage}`} />
          {banner && <div className={"tk-banner " + banner.kind} role="status"><span>{banner.text}</span>{banner.sub && <small>{banner.sub}</small>}</div>}
        </div>

        <div className="tk-pills" role="group" aria-label={s.pick}>
          {Array.from({ length: 15 }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" disabled={!!round || phase === "firing"} onClick={() => pick(n)}
              className={"tk-pill" + (n <= done ? " done" : "") + (n === viewStage ? " now" : "") + (round && n > viewStage ? " dim" : "")}
              title={ladder[n - 1] ? `${ladder[n - 1]!.surviveChance}% · ${ladder[n - 1]!.multiplier}x` : undefined}>{n}</button>
          ))}
        </div>
        <p className="tk-peek">{round && next ? `${s.next} ${next.stage}: ${s.survive} ${next.surviveChance}% · ${s.pays} ${next.multiplier}x` : peek}</p>

        {round ? (
          <>
            <div className="tk-pad">
              <div className="tk-dpad" role="group" aria-label={s.dpad}>
                {([["u", 0, "▲"], ["l", 3, "◀"], ["r", 1, "▶"], ["d", 2, "▼"]] as const).map(([k, d, ch]) => (
                  <button key={k} type="button" className={k} aria-label={k} onPointerDown={hold(d)} onPointerUp={stopMove} onPointerLeave={stopMove} onPointerCancel={stopMove}>{ch}</button>
                ))}
              </div>
              <button type="button" className="tk-fire" disabled={!ready} onClick={fire}>{s.fire}</button>
            </div>
            <button type="button" className={"zx-cta" + (round.canCashout && ready ? " live" : "")} disabled={!ready || !round.canCashout} onClick={cash}>
              {s.cashout}{round.canCashout ? ` · ${money(cashValue)}` : ""}
            </button>
          </>
        ) : (
          <>
            <p className="zx-note" style={{ textAlign: "center" }}>{s.hint}</p>
            <button type="button" className="zx-cta start" disabled={disabled || busy || !(amount > 0) || phase === "firing"} onClick={startRound}>{s.start}</button>
          </>
        )}

        <p className="zx-note">{s.note}</p>
        {rid && (
          <div className="tk-fair">
            <div>{s.round}: {rid.slice(0, 8)}</div>
            {hash && <div>{s.commit}: {hash.slice(0, 24)}…</div>}
            <div>{s.verify}</div>
          </div>
        )}
      </div>
    </div>
  );
}
