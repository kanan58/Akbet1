"use client";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { GameProps, TankLadderRow, TankResult, TankRoundView } from "./types";
import { SfxToggle, useSfx } from "./sfx";
import { buzz, calm, floor2, money } from "./zxkit";
import { api, API_CONFIGURED } from "../../lib/firebase";
import { STAGES, START_LIVES, bomb, buildGrid, damage, enemiesFor, fire, newGame, update, type Dir, type Game } from "./tankEngine";
import { ICONS, PX, burst, draw, newFx, stepFx, thumb } from "./tankDraw";
import { sound, unlockAudio } from "./tankSfx";
import "./zx.css";
import "./tank.css";

// Tank: a canvas battlefield (no images, no game engine library). WHAT HAPPENS IN A BET ROUND IS DECIDED ONLY BY THE
// SERVER: every "Fire" asks it to play the next stage (fixed, published odds, rolled from the round's committed seed).
// Driving there is for show. "Free arcade" is a real-time game with lives and power-ups that involves no coins at all.

const TEXT = {
  en: {
    start: "Start battle", fire: "FIRE", cashout: "CASH OUT", stage: "Stage", enemies: "Enemies", mult: "Multiplier", cash: "Cash-out value", next: "Next stage",
    survive: "survive", pays: "pays", hint: "Press FIRE to attack the next stage. After stage 1 you can cash out at any time.",
    note: "The server decides every stage with the odds shown. Moving and aiming your tank is for show only.",
    stageClear: "STAGE CLEAR", lost: "TANK DESTROYED", wonCash: "CASHED OUT", wonAll: "ALL 15 STAGES CLEARED", wonCap: "MAX WIN REACHED", gameOver: "GAME OVER",
    round: "Round", commit: "Seed hash (fixed before you play)", verify: "After the round, use Verify below to check the draw.", move: "Move", pick: "Stage select",
    resultLost: "Lost this round", resultWon: "Round won", cleared: "Stages cleared", bet: "Bet",
    battle: "Bet battle", arcade: "Free arcade", free: "Free play: no bet, no payout. Your skill here never changes a bet round.", play: "Play", again: "Play again", nextStage: "Next stage",
    wide: "Landscape", compact: "Compact", rotate: "Turn your phone sideways for the full view", lives: "Lives", score: "Score", combo: "Combo", best: "Best combo",
    pause: "Pause", resume: "Resume", quit: "Quit", paused: "PAUSED", bomb: "Bomb", light: "Light", medium: "Medium", heavy: "Heavy", failed: "Request failed. Switch to Compact to see why.",
    drag: "Drag to drive", tips: "Flashing tanks drop power-ups. Bones give points. Skulls destroy your tank.",
  },
  am: {
    start: "ጦርነት ጀምር", fire: "ተኩስ", cashout: "ገንዘብ ተቀበል", stage: "ደረጃ", enemies: "ጠላቶች", mult: "ብዜት", cash: "የሚቀበሉት", next: "ቀጣይ ደረጃ",
    survive: "የመትረፍ ዕድል", pays: "ይከፍላል", hint: "ቀጣዩን ደረጃ ለመሞከር ተኩስ ይጫኑ። ከመጀመሪያው ደረጃ በኋላ በማንኛውም ጊዜ መቀበል ይችላሉ።",
    note: "እያንዳንዱን ደረጃ ሰርቨሩ በሚታየው ዕድል ይወስናል። ታንኩን ማንቀሳቀስና ማነጣጠር ለማሳያ ብቻ ነው።",
    stageClear: "ደረጃ ተጠናቀቀ", lost: "ታንክዎ ወድሟል", wonCash: "ተቀብለዋል", wonAll: "ሁሉም 15 ደረጃዎች ተጠናቀዋል", wonCap: "ከፍተኛ ሽልማት ደርሷል", gameOver: "ጨዋታ አልቋል",
    round: "ዙር", commit: "የዘር ሃሽ (ከመጫወት በፊት የተወሰነ)", verify: "ከዙሩ በኋላ ከታች «ማረጋገጥ»ን ተጠቅመው ይፈትሹ።", move: "ንቀሳቀስ", pick: "ደረጃ ምረጥ",
    resultLost: "ዙሩን ተሸንፈዋል", resultWon: "ዙሩን አሸንፈዋል", cleared: "የተጠናቀቁ ደረጃዎች", bet: "ውርርድ",
    battle: "የውርርድ ጦርነት", arcade: "ነፃ ጨዋታ", free: "ነፃ ጨዋታ፦ ውርርድም ክፍያም የለውም። እዚህ ያለዎት ችሎታ የውርርድ ዙርን አይቀይርም።", play: "ጀምር", again: "እንደገና ተጫወት", nextStage: "ቀጣይ ደረጃ",
    wide: "አግድም እይታ", compact: "መደበኛ እይታ", rotate: "ለሙሉ እይታ ስልክዎን ወደ ጎን ያዙሩ", lives: "ህይወት", score: "ነጥብ", combo: "ተከታታይ", best: "ምርጥ ተከታታይ",
    pause: "አቁም", resume: "ቀጥል", quit: "ውጣ", paused: "ቆሟል", bomb: "ቦምብ", light: "ቀላል", medium: "መካከለኛ", heavy: "ከባድ", failed: "ጥያቄው አልተሳካም። ምክንያቱን ለማየት ወደ መደበኛ እይታ ይመለሱ።",
    drag: "ለመንዳት ይጎትቱ", tips: "ብልጭ የሚሉ ታንኮች ልዩ ኃይል ይጥላሉ። አጥንት ነጥብ ይሰጣል። የራስ ቅል ታንክዎን ያወድማል።",
  },
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Phase = "idle" | "ready" | "firing" | "over";
type Banner = { kind: "win" | "lose" | "clear"; text: string; sub?: string } | null;
type Server = TankRoundView | TankResult;
type Tab = "battle" | "arcade";
type Run = "off" | "on" | "paused" | "cleared" | "over";

const hudOf = (g: Game) => ({
  lives: g.lives, score: g.score, combo: g.combo, best: g.bestCombo, left: g.queue.length + g.foes.length, bombs: g.bombs,
  shield: Math.ceil(g.shield), rapid: Math.ceil(g.rapid), freeze: Math.ceil(g.freeze), fortify: Math.max(0, Math.ceil(g.fortify)),
  kills: [...g.kills] as [number, number, number],
});
type Hud = ReturnType<typeof hudOf>;

const CLEARED_KEY = "akbet.tank.cleared";

function StageThumb({ stage }: { stage: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (ctx) thumb(ctx, buildGrid(stage), 39);
  }, [stage]);
  return <canvas ref={ref} width={39} height={39} aria-hidden="true" />;
}

/** Floating analog stick: it appears under the thumb, wherever the thumb lands in the zone. */
function Joystick({ onDir, label, hint }: { onDir: (d: Dir | null, power?: number) => void; label: string; hint: string }) {
  const [stick, setStick] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  const origin = useRef<{ id: number; x: number; y: number } | null>(null);
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    origin.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    setStick({ x: e.clientX - r.left, y: e.clientY - r.top, dx: 0, dy: 0 });
  };
  const move = (e: ReactPointerEvent) => {
    const o = origin.current;
    if (!o || o.id !== e.pointerId) return;
    const dx = e.clientX - o.x, dy = e.clientY - o.y, len = Math.hypot(dx, dy), k = len > 40 ? 40 / len : 1;
    setStick((s) => (s ? { ...s, dx: dx * k, dy: dy * k } : s));
    // 12 px dead zone, then speed grows with the push (40-100%); the dominant axis picks the direction
    onDir(len < 12 ? null : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0, 0.4 + 0.6 * Math.min(1, (len - 12) / 28));
  };
  const up = (e: ReactPointerEvent) => {
    if (origin.current?.id !== e.pointerId) return;
    origin.current = null;
    setStick(null);
    onDir(null);
  };
  useEffect(() => () => onDir(null), [onDir]);
  return (
    <div className="tk-stick" role="application" aria-label={label} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onContextMenu={(e) => e.preventDefault()}>
      {stick ? (
        <span className="tk-base" style={{ left: stick.x, top: stick.y }}><i style={{ transform: `translate(${stick.dx}px, ${stick.dy}px)` }} /></span>
      ) : (
        <span className="tk-base idle"><i /><small>{hint}</small></span>
      )}
    </div>
  );
}

interface TankProps extends Omit<GameProps, "runBet"> {
  round: TankRoundView | null;                 // the open round from the server, or null
  onStart: () => Promise<Server | undefined>;
  onAdvance: () => Promise<Server | undefined>;
  onCashout: () => Promise<Server | undefined>;
}

export default function TankGame({ amount, busy, disabled, lang, lastOut, round, onStart, onAdvance, onCashout }: TankProps) {
  const s = TEXT[lang];
  const { muted, toggle } = useSfx();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const play = useCallback((n: Parameters<typeof sound>[0]) => { if (!mutedRef.current) sound(n); }, []);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game>(newGame(1, "show"));
  const fx = useRef(newFx());
  const held = useRef<Dir | null>(null);
  const heldPower = useRef(1);
  const trigger = useRef(false);
  const hideMe = useRef(false);
  const stillRef = useRef(false);
  const alive = useRef(true);

  const [phase, setPhase] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const setPh = useCallback((p: Phase) => { phaseRef.current = p; setPhase(p); }, []);
  const [tab, setTabState] = useState<Tab>("battle");
  const tabRef = useRef<Tab>("battle");
  const [run, setRunState] = useState<Run>("off");
  const runRef = useRef<Run>("off");
  const setRun = useCallback((r: Run) => { runRef.current = r; setRunState(r); }, []);
  const [hud, setHud] = useState<Hud>(() => hudOf(game.current));
  const [viewStage, setViewStage] = useState(1);
  const [foes, setFoes] = useState(enemiesFor(1));
  const [banner, setBanner] = useState<Banner>(null);
  const [ladder, setLadder] = useState<TankLadderRow[]>([]);
  const [done1, setDone1] = useState<number[]>([]); // arcade stages beaten on this phone
  const [wide, setWide] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback((stage: number, mode: "show" | "play", carry?: { lives: number; score: number; bombs: number }) => {
    const g = newGame(stage, mode, Math.random, carry);
    if (mode === "show" && stillRef.current) g.freeze = Infinity;
    game.current = g;
    fx.current = newFx();
    hideMe.current = false;
    held.current = null;
    trigger.current = false;
    setViewStage(stage);
    setFoes(enemiesFor(stage));
    setHud(hudOf(g));
  }, []);

  // turn what happened in the engine into particles, shake, hit-stop and sound
  const consume = useCallback(() => {
    const g = game.current, f = fx.current, soft = stillRef.current;
    for (const e of g.events) {
      if (e.t === "brick") { if (!soft) { burst(f, e.x, e.y, ["#c2602f", "#f59e6b", "#6e2f14"], e.broke ? 18 : 7); f.shake = Math.max(f.shake, e.broke ? 4 : 2); } play("brick"); }
      else if (e.t === "hit") { if (!soft) { burst(f, e.x, e.y, ["#fde047", "#fff"], 10); f.shake = Math.max(f.shake, 5); f.freeze = 0.05; } play("hit"); }
      else if (e.t === "boom") { if (!soft) { burst(f, e.x, e.y, ["#fbbf24", "#f97316", "#ef4444", "#fff"], e.big ? 40 : 24, e.big ? 190 : 140); f.shake = e.big ? 12 : 8; f.freeze = 0.08; } play("boom"); if (g.mode === "play") buzz(30); }
      else if (e.t === "score") { f.floats.push({ x: (e.x + 0.5) * 32, y: e.y * 32 + 8, life: 0.9, text: `+${e.points}${e.combo > 1 ? ` x${Math.min(5, e.combo)}` : ""}` }); }
      else if (e.t === "bomb") { if (!soft) { f.flash = 0.9; f.shake = 14; } play("bomb"); }
      else if (e.t === "clear") { if (g.mode === "play") { play("clear"); setRun("cleared"); setDone1((d) => { const n = d.includes(g.stage) ? d : [...d, g.stage]; try { localStorage.setItem(CLEARED_KEY, JSON.stringify(n)); } catch { /* storage blocked */ } return n; }); } }
      else if (e.t === "over") { if (g.mode === "play") { play("over"); buzz([60, 40, 90]); setRun("over"); } }
      else play(e.t);
    }
    g.events.length = 0;
  }, [play, setRun]);

  // game loop: 30 fps in the arcade, 15 fps behind a bet round, 4-20 fps for reduced motion / data saver
  useEffect(() => {
    alive.current = true;
    stillRef.current = calm();
    if (stillRef.current) game.current.freeze = Infinity;
    try { const d = JSON.parse(localStorage.getItem(CLEARED_KEY) ?? "[]"); if (Array.isArray(d)) setDone1(d.filter((n) => typeof n === "number")); } catch { /* storage blocked */ }
    let raf = 0, last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const g = game.current, playing = g.mode === "play" && runRef.current !== "off";
      const fps = playing ? (stillRef.current ? 20 : 30) : stillRef.current ? 4 : 15;
      if (now - last < 1000 / fps - 2) return;
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      const ctx = canvasRef.current?.getContext("2d");
      if (!ctx) return;
      const frozen = runRef.current === "paused" || (g.mode === "play" && runRef.current === "off");
      if (!frozen) {
        if (fx.current.freeze > 0) fx.current.freeze -= dt; // hit-stop
        else {
          if (trigger.current && g.mode === "play") fire(g);
          update(g, dt, held.current, heldPower.current);
          consume();
        }
        stepFx(fx.current, dt);
      }
      draw(ctx, g, fx.current, hideMe.current);
      if (g.mode === "play") setHud((h) => { const n = hudOf(g); return JSON.stringify(n) === JSON.stringify(h) ? h : n; });
    };
    raf = requestAnimationFrame(loop);
    const hidden = () => { if (document.hidden && runRef.current === "on") setRun("paused"); };
    document.addEventListener("visibilitychange", hidden);
    return () => { alive.current = false; cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", hidden); };
  }, [consume, setRun]);

  // wide mode follows the way the phone is held; the button overrides it until the next rotation
  useEffect(() => {
    const side = window.matchMedia("(orientation: landscape) and (pointer: coarse) and (max-height: 600px)");
    const tall = window.matchMedia("(orientation: portrait)");
    const onSide = () => setWide(side.matches);
    const onTall = () => setPortrait(tall.matches);
    if (side.matches) setWide(true);
    onTall();
    side.addEventListener("change", onSide);
    tall.addEventListener("change", onTall);
    return () => { side.removeEventListener("change", onSide); tall.removeEventListener("change", onTall); };
  }, []);
  useEffect(() => {
    if (!wide) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [wide]);

  // the stage table (survive chance and multiplier per stage) comes from the server, once
  useEffect(() => {
    if (!API_CONFIGURED) return;
    api("/games/tank/config").then((c: any) => { if (alive.current && Array.isArray(c?.ladder)) setLadder(c.ladder); }).catch(() => {});
  }, []);

  const setTab = useCallback((t: Tab) => {
    if (t === tabRef.current) return;
    tabRef.current = t;
    setTabState(t);
    setRun("off");
    setBanner(null);
    if (phaseRef.current === "over") setPh("idle");
    load(1, t === "arcade" ? "play" : "show");
  }, [load, setPh, setRun]);

  // reload / returning to the page with an open round: show the stage the tank is fighting
  useEffect(() => {
    if (round && phaseRef.current === "idle") { setTab("battle"); load(Math.min(round.stages, round.stage + 1), "show"); setBanner(null); setPh("ready"); }
    if (!round && phaseRef.current === "ready") setPh("idle");
  }, [round]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- bet round (the server decides) ----
  const explodeFoes = useCallback(async () => {
    const g = game.current;
    for (const f of [...g.foes]) {
      while (f.hp > 0) { // 1, 2 or 3 visible hits, by tier
        damage(g, f);
        consume();
        if (!stillRef.current) await sleep(f.hp > 0 ? 130 : 90);
      }
      setFoes((n) => Math.max(0, n - 1));
    }
    setFoes(0);
  }, [consume]);

  const fin = (lastOut?.game === "tank" && lastOut.status && lastOut.status !== "open" ? lastOut : null) as TankResult | null;

  const startRound = async () => {
    if (disabled || busy || phaseRef.current === "firing") return;
    unlockAudio();
    setFailed(false);
    const r = await onStart();
    if (!r) { setFailed(true); return; }
    if (r.status !== "open") return;
    load(1, "show");
    setBanner(null);
    setPh("ready");
  };

  const attack = async () => {
    if (!round || phaseRef.current !== "ready" || busy || disabled) return;
    setPh("firing");
    setFailed(false);
    if (!stillRef.current) { game.current.me.reload = 0; fire(game.current); consume(); } else play("shoot");
    buzz(15);
    const [r] = await Promise.all([onAdvance(), sleep(stillRef.current ? 0 : 500)]);
    if (!alive.current) return;
    if (!r) { setFailed(true); setPh("ready"); return; } // the hub shows the error and re-reads the round
    if (r.status === "open") {          // stage cleared, the round goes on
      await explodeFoes();
      setBanner({ kind: "clear", text: s.stageClear, sub: `${r.multiplier}x` });
      play("power");
      await sleep(stillRef.current ? 400 : 900);
      if (!alive.current) return;
      load(Math.min(r.stages, r.stage + 1), "show");
      setBanner(null);
      setPh("ready");
    } else if (r.status === "lost") {   // the tank is destroyed
      const g = game.current;
      hideMe.current = true;
      fx.current.flash = stillRef.current ? 0 : 0.8;
      g.events.push({ t: "boom", x: g.me.x, y: g.me.y, big: true });
      consume();
      buzz([60, 40, 90]);
      await sleep(stillRef.current ? 300 : 900);
      play("over");
      setBanner({ kind: "lose", text: s.lost, sub: s.gameOver });
      setPh("over");
    } else {                            // all 15 stages cleared, or the max win was reached: paid out by the server
      await explodeFoes();
      play("clear");
      setBanner({ kind: "win", text: r.end === "cap" ? s.wonCap : s.wonAll, sub: `${r.multiplier}x · ${money(r.payout)}` });
      setPh("over");
    }
  };

  const cash = async () => {
    if (!round || !round.canCashout || phaseRef.current !== "ready" || busy || disabled) return;
    setPh("firing");
    setFailed(false);
    const r = await onCashout();
    if (!alive.current) return;
    if (!r || r.status === "open") { if (!r) setFailed(true); setPh("ready"); return; }
    await explodeFoes();
    play("clear"); buzz(30);
    setBanner({ kind: "win", text: s.wonCash, sub: `${r.multiplier}x · ${money(r.payout)}` });
    setPh("over");
  };

  // ---- arcade (no coins) ----
  const startArcade = (stage: number, carry?: { lives: number; score: number; bombs: number }) => {
    unlockAudio();
    load(stage, "play", carry);
    setRun("on");
  };
  const stopArcade = () => { setRun("off"); load(viewStage, "play"); };
  const nextArcade = () => { const g = game.current; startArcade((g.stage % STAGES) + 1, { lives: g.lives, score: g.score, bombs: g.bombs }); };
  const togglePause = () => { if (runRef.current === "on") setRun("paused"); else if (runRef.current === "paused") setRun("on"); };
  const dropBomb = () => { if (runRef.current === "on" && bomb(game.current)) consume(); };
  const shootDown = () => { if (runRef.current !== "on") return; trigger.current = true; fire(game.current); consume(); };
  const shootUp = () => { trigger.current = false; };

  const onDir = useCallback((d: Dir | null, power = 1) => { held.current = d; heldPower.current = power; }, []);

  const keysRef = useRef({ attack, shootDown, shootUp, togglePause, dropBomb });
  keysRef.current = { attack, shootDown, shootUp, togglePause, dropBomb };
  useEffect(() => {
    const dirs: Record<string, Dir> = { arrowup: 0, arrowright: 1, arrowdown: 2, arrowleft: 3, w: 0, d: 1, s: 2, a: 3 };
    let pressed: string[] = [];
    const typing = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k in dirs) { e.preventDefault(); pressed = [...pressed.filter((p) => p !== k), k]; held.current = dirs[k]!; heldPower.current = 1; }
      else if (k === " " || k === "enter") {
        if (tabRef.current === "arcade" && runRef.current === "on") { e.preventDefault(); if (!e.repeat) keysRef.current.shootDown(); }
        else if (tabRef.current === "battle" && phaseRef.current === "ready") { e.preventDefault(); if (!e.repeat) void keysRef.current.attack(); }
      } else if (k === "p") keysRef.current.togglePause();
      else if (k === "b") keysRef.current.dropBomb();
      else if (k === "escape") setWide(false);
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === " " || k === "enter") keysRef.current.shootUp();
      if (!(k in dirs)) return;
      pressed = pressed.filter((p) => p !== k);
      const top = pressed[pressed.length - 1];
      held.current = top ? dirs[top]! : null;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, []);

  // ---- view ----
  const arcade = tab === "arcade";
  const playing = arcade && (run === "on" || run === "paused");
  const ready = !!round && phase === "ready" && !busy && !disabled;
  const done = round ? round.stage : fin ? fin.stages : 0;
  const cashValue = round ? floor2(round.bet * round.multiplier) : 0;
  const row = ladder[viewStage - 1];
  const peek = row ? `${s.stage} ${row.stage}: ${s.survive} ${row.surviveChance}% · ${s.pays} ${row.multiplier}x` : "";
  const next = round?.next;
  const locked = arcade ? playing : !!round || phase === "firing";
  const pick = (n: number) => {
    if (locked || n < 1 || n > STAGES) return;
    setRun("off");
    load(n, arcade ? "play" : "show");
    setBanner(null);
    if (phase === "over") setPh("idle");
  };
  const rid = round?.roundId ?? fin?.roundId;
  const hash = round?.seedHash ?? (fin?.proof?.seedHash as string | undefined);
  const timers = ([["shield", hud.shield], ["rapid", hud.rapid], ["freeze", hud.freeze], ["fortify", hud.fortify]] as const).filter(([, t]) => t > 0);

  const summary = arcade && (run === "cleared" || run === "over") && (
    <div className="tk-summary" role="status">
      <strong className={run}>{run === "over" ? s.gameOver : s.stageClear}</strong>
      <div className="tk-score">{hud.score}</div>
      <ul>
        {([s.light, s.medium, s.heavy] as const).map((name, i) => <li key={name} className={"t" + (i + 1)}>{name} <b>×{hud.kills[i]}</b></li>)}
      </ul>
      <div className="tk-meta">{s.best}: <b>{hud.best}</b> · {s.lives}: <b>{hud.lives}</b></div>
      <button type="button" onClick={() => (run === "over" ? startArcade(viewStage) : nextArcade())}>{run === "over" ? s.again : s.nextStage}</button>
    </div>
  );

  const status = arcade ? (
    <div className="tk-info">
      <span>{s.stage} <b>{viewStage}/{STAGES}</b></span>
      <span className="tk-lives" aria-label={`${s.lives} ${hud.lives}`}>{ICONS.life} <b>{run === "off" ? START_LIVES : hud.lives}</b></span>
      <span>{s.score}: <b>{hud.score}</b></span>
      <span>{s.enemies}: <b>{run === "off" ? enemiesFor(viewStage) : hud.left}</b></span>
      {hud.combo > 1 && <span key={hud.combo} className="tk-combo">{s.combo} x{hud.combo}</span>}
      {timers.map(([k, t]) => <span key={k} className="tk-buff">{ICONS[k]} {t}</span>)}
    </div>
  ) : (
    <div className="tk-info"><span>{s.stage} <b>{viewStage}/{STAGES}</b></span><span>{s.enemies}: <b>{foes}</b></span></div>
  );

  const field = (
    <div className="tk-field">
      <canvas ref={canvasRef} width={PX} height={PX} role="img" aria-label={`${s.stage} ${viewStage}`} />
      {!arcade && banner && <div className={"tk-banner " + banner.kind} role="status"><span>{banner.text}</span>{banner.sub && <small>{banner.sub}</small>}</div>}
      {arcade && run === "paused" && <div className="tk-banner clear"><span>{s.paused}</span></div>}
      {summary}
    </div>
  );

  const stick = <Joystick onDir={onDir} label={s.move} hint={s.drag} />;

  const actions = arcade ? (
    <div className="tk-actions">
      {playing ? (
        <>
          <button type="button" className="tk-fire" disabled={run !== "on"} onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); shootDown(); }} onPointerUp={shootUp} onPointerCancel={shootUp} onContextMenu={(e) => e.preventDefault()}>{s.fire}</button>
          <div className="tk-utils">
            <button type="button" disabled={run !== "on" || hud.bombs === 0} onClick={dropBomb}>{ICONS.grenade} {s.bomb} {hud.bombs}</button>
            <button type="button" onClick={togglePause}>{run === "paused" ? s.resume : s.pause}</button>
            <button type="button" onClick={stopArcade}>{s.quit}</button>
          </div>
        </>
      ) : (
        <button type="button" className="zx-cta start" onClick={() => startArcade(viewStage)}>{s.play}</button>
      )}
    </div>
  ) : (
    <div className="tk-actions">
      {round ? (
        <>
          <button type="button" className="tk-fire" disabled={!ready} onClick={attack}>{s.fire}</button>
          <button type="button" className={"zx-cta" + (round.canCashout && ready ? " live" : "")} disabled={!ready || !round.canCashout} onClick={cash}>
            {s.cashout}{round.canCashout ? ` · ${money(cashValue)}` : ""}
          </button>
        </>
      ) : (
        <button type="button" className="zx-cta start" disabled={disabled || busy || !(amount > 0) || phase === "firing"} onClick={startRound}>{s.start}{wide && amount > 0 ? ` · ${money(amount)}` : ""}</button>
      )}
    </div>
  );

  const bar = !arcade && round && (
    <div className="zx-bar" aria-live="polite">
      <div><div className="zx-k">{s.mult}</div><div key={round.multiplier} className={"zx-v " + (round.multiplier > 0 ? "em pop" : "dim")}>{round.multiplier > 0 ? `${round.multiplier}x` : "—"}</div></div>
      <div className="zx-right"><div className="zx-k">{s.cash}</div><div key={cashValue} className={"zx-v " + (round.canCashout ? "pop" : "dim")}>{round.canCashout ? money(cashValue) : "0.00"}</div></div>
      <div className="zx-sub"><span>{s.cleared}: <b>{round.stage}/{round.stages}</b></span><span>{s.bet}: <b>{money(round.bet)}</b></span></div>
    </div>
  );

  const result = !arcade && !round && fin && (
    <div className={"zx-banner " + (fin.status === "lost" ? "lose" : fin.status === "push" ? "push" : "win")} role="status">
      <span>{fin.status === "lost" ? s.resultLost : s.resultWon}{fin.status !== "lost" && typeof fin.multiplier === "number" && fin.multiplier > 0 && <small>{fin.multiplier}x</small>}</span>
      <span className="amt">{fin.status === "lost" ? "0.00" : money(Number(fin.payout ?? 0))}</span>
    </div>
  );

  const head = (
    <div className="zx-head">
      <div className="tk-tabs" role="tablist">
        {(["battle", "arcade"] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} disabled={!!round || phase === "firing" || playing} onClick={() => setTab(t)}>{s[t]}</button>
        ))}
      </div>
      <button type="button" className="tk-view" onClick={() => setWide((w) => !w)}>{wide ? s.compact : s.wide}</button>
      <SfxToggle muted={muted} onToggle={toggle} lang={lang} />
    </div>
  );

  if (wide) {
    return (
      <div className="zx tk tk-wide" role="dialog" aria-modal="true" aria-label="Tank">
        <div className="tk-top">
          {head}
          <div className="tk-strip-line">
            <button type="button" aria-label={`${s.stage} -`} disabled={locked || viewStage <= 1} onClick={() => pick(viewStage - 1)}>◀</button>
            {status}
            <button type="button" aria-label={`${s.stage} +`} disabled={locked || viewStage >= STAGES} onClick={() => pick(viewStage + 1)}>▶</button>
          </div>
          {portrait && <p className="tk-rotate">↻ {s.rotate}</p>}
        </div>
        <div className="tk-left">{bar}{result}{stick}</div>
        {field}
        <div className="tk-right">
          {!arcade && failed && <p className="tk-rotate">{s.failed}</p>}
          <p className="zx-note">{arcade ? s.free : s.note}</p>
          {actions}
        </div>
      </div>
    );
  }

  return (
    <div className="zx tk">
      {head}
      <div className="zx-panel">
        {bar}
        {result}
        {status}
        {field}

        <div className="tk-pills" role="group" aria-label={s.pick}>
          {Array.from({ length: STAGES }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" disabled={locked} onClick={() => pick(n)} aria-pressed={n === viewStage}
              className={"tk-pill" + ((arcade ? done1.includes(n) : n <= done) ? " done" : "") + (n === viewStage ? " now" : "") + (!arcade && round && n > viewStage ? " dim" : "")}
              title={!arcade && ladder[n - 1] ? `${ladder[n - 1]!.surviveChance}% · ${ladder[n - 1]!.multiplier}x` : undefined}>
              <StageThumb stage={n} /><span>{n}</span>
            </button>
          ))}
        </div>
        <p className="tk-peek">{arcade ? s.tips : round && next ? `${s.next} ${next.stage}: ${s.survive} ${next.surviveChance}% · ${s.pays} ${next.multiplier}x` : peek}</p>

        {!arcade && !round && <p className="zx-note" style={{ textAlign: "center" }}>{s.hint}</p>}
        <div className="tk-pad">{stick}{actions}</div>

        <p className="zx-note">{arcade ? s.free : s.note}</p>
        {!arcade && rid && (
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
