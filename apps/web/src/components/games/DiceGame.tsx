"use client";
import { useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import { api, API_CONFIGURED } from "../../lib/firebase";
import { fmt } from "../../ui";
import "./dice.css";

const TEXT = {
  en: {
    chance: "Win chance", over: "Roll over", under: "Roll under", play: "Play Dice", target: "Target",
    multiplier: "Multiplier", payout: "Potential payout", rolled: "Rolled", win: "WIN", lose: "LOSS", push: "PUSH",
    rolling: "Rolling…", hint: "Place your bet and roll", soundOn: "Sound on", soundOff: "Sound off", gauge: "Dice gauge",
  },
  am: {
    chance: "የማሸነፍ እድል", over: "ከፍ ይሁን", under: "ዝቅ ይሁን", play: "ዳይስ ተጫወት", target: "ዒላማ",
    multiplier: "ማባዣ", payout: "ሊገኝ የሚችል ክፍያ", rolled: "የወጣው", win: "አሸነፉ", lose: "ተሸነፉ", push: "እኩል",
    rolling: "እየተንከባለለ…", hint: "ውርርድ ያስገቡና ያንከባልሉ", soundOn: "ድምፅ ክፍት", soundOff: "ድምፅ ዝግ", gauge: "የዳይስ መለኪያ",
  },
};

// ---------- timings ----------
const MIN_ROLL_MS = 800; // the tumble always shows at least this long, even on a fast connection
const SETTLE_MS = 650;   // landing animation; the result badge and sound come right after it

// ---------- face helpers ----------
// Rotation that brings face n to the front. Always "rotateX() rotateY()" so the settle keyframe interpolates as spins.
const SHOW: Record<number, string> = {
  1: "rotateX(0deg) rotateY(0deg)",
  2: "rotateX(0deg) rotateY(-90deg)",
  3: "rotateX(-90deg) rotateY(0deg)",
  4: "rotateX(90deg) rotateY(0deg)",
  5: "rotateX(0deg) rotateY(90deg)",
  6: "rotateX(0deg) rotateY(180deg)",
};
// Pip cells on a 3x3 grid (1..9, row by row).
const PIPS: Record<number, number[]> = {
  1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9],
};
const FACES = [1, 2, 3, 4, 5, 6];

// The pips are decoration only. The number on the badge is the real server roll; the two faces are derived from it.
function facesFor(roll: number): [number, number] {
  return [1 + (Math.floor(roll) % 6), 1 + (Math.round(roll * 100) % 6)];
}

function Die({ face }: { face: number }) {
  return (
    <div className="die" aria-hidden="true">
      <div className="die-fly">
        <div className="die-tilt">
          <div className="die-cube" style={{ transform: SHOW[face] }}>
            {FACES.map((n) => (
              <div key={n} className={"face f" + n}>
                {PIPS[n].map((c) => (
                  <i key={c} className="pip" style={{ gridRow: Math.ceil(c / 3), gridColumn: ((c - 1) % 3) + 1 }} />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------- Web Audio (no files, created on the first tap) ----------
let actx: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    if (!actx) {
      const C = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!C) return null;
      actx = new C();
    }
    if (actx && actx.state === "suspended") void actx.resume();
    return actx;
  } catch {
    return null;
  }
}
function tone(c: AudioContext, f0: number, f1: number, at: number, dur: number, type: OscillatorType, vol: number) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.03);
}
const sfx = {
  tumble() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    for (let i = 0; i < 9; i++) tone(c, 650 + Math.random() * 600, 160, t + i * 0.075 + Math.random() * 0.02, 0.05, "square", 0.04);
  },
  win() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      tone(c, f, f, t + i * 0.09, 0.3, "sine", 0.11);
      tone(c, f * 2, f * 2, t + i * 0.09, 0.18, "triangle", 0.035);
    });
  },
  loss() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    tone(c, 240, 120, t, 0.34, "sawtooth", 0.06);
    tone(c, 180, 90, t + 0.18, 0.4, "sawtooth", 0.05);
  },
};
const MUTE_KEY = "akbet.dice.mute";

// ---------- live quote (server-authoritative multiplier) ----------
interface Quote { multiplier: number; chance: number; maxPayout?: number }
const quoteCache = new Map<string, { q: Quote; t: number }>();

function useDiceQuote(target: number, over: boolean): Quote | null {
  const key = `${target}:${over ? 1 : 0}`;
  const [state, setState] = useState<{ key: string; q: Quote | null } | null>(null);
  useEffect(() => {
    if (!API_CONFIGURED) return;
    const hit = quoteCache.get(key);
    if (hit && Date.now() - hit.t < 60_000) {
      setState({ key, q: hit.q });
      return;
    }
    let dead = false;
    const id = setTimeout(() => {
      api(`/games/dice/quote?target=${target}&over=${over}`)
        .then((r: any) => {
          if (dead) return;
          if (r && typeof r.multiplier === "number") {
            quoteCache.set(key, { q: r, t: Date.now() });
            setState({ key, q: r });
          } else setState({ key, q: null });
        })
        .catch(() => { if (!dead) setState({ key, q: null }); });
    }, 220);
    return () => { dead = true; clearTimeout(id); };
  }, [key, target, over]);
  return state && state.key === key ? state.q : null;
}

const money = (n: number) => Math.floor(n * 100 + 1e-9) / 100; // same rounding as the server

type Phase = "idle" | "rolling" | "settling";

export default function DiceGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [chance, setChance] = useState(50);
  const [over, setOver] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [shown, setShown] = useState<any>(() => (lastOut?.game === "dice" ? lastOut : null));
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const alive = useRef(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const target = over ? 100 - chance : chance;
  const quote = useDiceQuote(target, over);
  const locked = disabled || busy || phase !== "idle";

  useEffect(() => {
    alive.current = true;
    try { const m = localStorage.getItem(MUTE_KEY) === "1"; mutedRef.current = m; setMuted(m); } catch { /* storage blocked */ }
    return () => { alive.current = false; timers.current.forEach(clearTimeout); };
  }, []);

  // keep the tumble sound going while a slow request is still in flight
  useEffect(() => {
    if (phase !== "rolling") return;
    const id = setInterval(() => { if (!mutedRef.current) sfx.tumble(); }, 700);
    return () => clearInterval(id);
  }, [phase]);

  const toggleMute = () => {
    const m = !mutedRef.current;
    mutedRef.current = m;
    setMuted(m);
    try { localStorage.setItem(MUTE_KEY, m ? "1" : "0"); } catch { /* storage blocked */ }
    if (!m) audio();
  };

  const wait = (ms: number) => new Promise<void>((res) => { timers.current.push(setTimeout(res, ms)); });

  const play = async () => {
    if (locked || !(amount > 0)) return;
    setPhase("rolling");
    if (!mutedRef.current) { audio(); sfx.tumble(); } // the tap is the user gesture that unlocks audio
    const t0 = Date.now();
    let r: any;
    try {
      r = await runBet("/games/dice", { amount, target, over });
    } catch {
      r = undefined;
    }
    const left = MIN_ROLL_MS - (Date.now() - t0);
    if (left > 0) await wait(left);
    if (!alive.current) return;
    if (r && r.game === "dice" && r.roll !== undefined) {
      setShown(r);
      setPhase("settling");
      await wait(SETTLE_MS);
      if (!alive.current) return;
      setPhase("idle");
      if (!mutedRef.current) (r.won ? sfx.win : r.push ? undefined : sfx.loss)?.();
    } else {
      setPhase("idle"); // error or rejected bet: the hub already shows the message
    }
  };

  // ---- derived display ----
  const roll = shown ? Number(shown.roll) : null;
  const [fa, fb] = roll !== null ? facesFor(roll) : [3, 5];
  const outcome: "win" | "lose" | "push" | null = !shown || phase !== "idle" ? null : shown.won ? "win" : shown.push ? "push" : "lose";
  const winStart = over ? target : 0;
  const winWidth = over ? 100 - target : target;
  const mult = quote ? quote.multiplier : null;
  let potential: number | null = null;
  if (mult !== null && amount > 0) {
    potential = money(amount * mult);
    if (quote && typeof quote.maxPayout === "number" && quote.maxPayout > 0) potential = Math.min(potential, quote.maxPayout);
  }

  return (
    <div className="dice-wrap">
      <div className={"dice-stage" + (phase === "rolling" ? " rolling" : phase === "settling" ? " settling" : "") + (outcome ? " " + outcome : "")}>
        <div className="dice-bokeh" aria-hidden="true">
          <i className="b1" /><i className="b2" /><i className="b3" /><i className="b4" /><i className="b5" />
        </div>
        <div className="dice-shadow" aria-hidden="true" />
        <div className="dice-row">
          <Die face={fa} />
          <Die face={fb} />
        </div>
        <button type="button" className="dice-mute" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? s.soundOff : s.soundOn} title={muted ? s.soundOff : s.soundOn}>
          {muted ? "🔇" : "🔊"}
        </button>
        {phase === "rolling" && <div className="dice-hint" role="status">{s.rolling}</div>}
        {phase === "idle" && !shown && <div className="dice-hint">{s.hint}</div>}
        {outcome && roll !== null && (
          <div className="dice-badge" role="status" aria-live="polite">
            <span>{s.rolled}</span>
            <span className="num">{roll.toFixed(2)}</span>
            <span className={"tag " + outcome}>{outcome === "win" ? s.win : outcome === "push" ? s.push : s.lose}</span>
            {outcome === "win" && <span className="amt win">+{fmt(shown.payout)}</span>}
            {outcome === "lose" && <span className="amt lose">−{fmt(shown.bet)}</span>}
          </div>
        )}
      </div>

      <svg viewBox="0 0 300 44" style={{ width: "100%", height: "auto", marginBottom: 8 }} role="img" aria-label={s.gauge}>
        <rect x="6" y="16" width="288" height="14" rx="7" fill="var(--red)" opacity="0.35" />
        <rect x={6 + (winStart / 100) * 288} y="16" width={(winWidth / 100) * 288} height="14" rx="7" fill="var(--green)" opacity="0.85" />
        {roll !== null && phase === "idle" && (
          <g style={{ transition: "transform 0.25s ease" }} transform={`translate(${6 + (roll / 100) * 288}, 0)`}>
            <polygon points="-5,6 5,6 0,14" fill="var(--gold)" />
            <text x="0" y="42" textAnchor="middle" fill="var(--gold)" fontSize="11" fontWeight="700">{roll.toFixed(2)}</text>
          </g>
        )}
      </svg>

      <div className="dice-stats">
        <div className="dice-stat">
          <span className="k">{s.multiplier}</span>
          <span className="v mult">{mult !== null ? `${mult.toFixed(2)}x` : "—"}</span>
        </div>
        <div className="dice-stat">
          <span className="k">{s.payout}</span>
          <span className="v pay">{potential !== null ? fmt(potential) : "—"}</span>
        </div>
      </div>

      <div className="top" style={{ marginBottom: 4 }}>
        <span className="muted">{s.chance}: <b>{chance}%</b></span>
        <span className="muted">{s.target}: <b>{over ? `≥ ${target}` : `< ${target}`}</b></span>
      </div>
      <input
        type="range"
        min={2}
        max={98}
        value={chance}
        disabled={locked}
        onChange={(e) => setChance(Number(e.target.value))}
        style={{ width: "100%", marginBottom: 8 }}
        aria-label={s.chance}
      />
      <div className="scroll" style={{ marginBottom: 8 }}>
        {[10, 25, 50, 75].map((c) => (
          <button key={c} type="button" disabled={locked} className={"btn small " + (chance === c ? "" : "ghost")} onClick={() => setChance(c)}>{c}%</button>
        ))}
        <button type="button" disabled={locked} className={"btn small " + (over ? "" : "ghost")} onClick={() => setOver((v) => !v)}>
          {over ? s.over : s.under}
        </button>
      </div>
      <button className="btn block" disabled={locked || !(amount > 0)} onClick={play}>
        {phase === "idle" ? s.play : s.rolling}
      </button>
    </div>
  );
}
