"use client";
import { useEffect, useRef, useState } from "react";
import type { GameProps } from "./types";
import { api, API_CONFIGURED } from "../../lib/firebase";
import { fmt } from "../../ui";
import { type DicePick, pickLabel } from "./diceInfo";
import "./dice.css";

const TEXT = {
  en: {
    step2: "2 · Pick the dice", step3: "3 · Roll",
    easy: "Easy Odds", exact: "Exact Numbers", first: "1st Dice", second: "2nd Dice",
    odd: "Odd", even: "Even", oddHint: "1 · 3 · 5", evenHint: "2 · 4 · 6",
    chance: "Win chance", multiplier: "Multiplier", payout: "Potential payout",
    play: "Roll Dice", rolling: "Rolling…", hint: "Pick both dice, then roll",
    rolled: "Rolled", win: "WIN", lose: "LOSS", push: "PUSH", soundOn: "Sound on", soundOff: "Sound off",
  },
  am: {
    step2: "2 · ዳይሶችን ይምረጡ", step3: "3 · ያንከባልሉ",
    easy: "ቀላል ዕድል", exact: "ትክክለኛ ቁጥር", first: "1ኛ ዳይስ", second: "2ኛ ዳይስ",
    odd: "ጎዶሎ", even: "ጥንድ", oddHint: "1 · 3 · 5", evenHint: "2 · 4 · 6",
    chance: "የማሸነፍ እድል", multiplier: "ማባዣ", payout: "ሊገኝ የሚችል ክፍያ",
    play: "ዳይስ አንከባልል", rolling: "እየተንከባለለ…", hint: "ሁለቱንም ዳይሶች ይምረጡና ያንከባልሉ",
    rolled: "የወጣው", win: "አሸነፉ", lose: "ተሸነፉ", push: "እኩል", soundOn: "ድምፅ ክፍት", soundOff: "ድምፅ ዝግ",
  },
};

// ---------- timings ----------
const MIN_ROLL_MS = 800; // the tumble always shows at least this long, even on a fast connection
const SETTLE_MS = 650;   // landing animation; the result badge and sound come right after it

// ---------- dice faces ----------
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

function Die({ face, mark }: { face: number; mark?: "hit" | "miss" }) {
  return (
    <div className={"die" + (mark ? " " + mark : "")} aria-hidden="true">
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
      {mark && <span className={"die-mark " + mark}>{mark === "hit" ? "✓" : "✕"}</span>}
    </div>
  );
}

// ---------- picks & odds ----------
type Mode = "easy" | "exact";
const faceOf = (n: unknown): number | null => {
  const v = Number(n);
  return Number.isInteger(v) && v >= 1 && v <= 6 ? v : null;
};
// Same rules as the server (engine.ts): Odd/Even covers 3 faces, an exact number covers 1.
const hits = (p: unknown, face: number): boolean => (p === "odd" ? face % 2 === 1 : p === "even" ? face % 2 === 0 : Number(p) === face);
const faceCount = (p: DicePick): number => (p === "odd" || p === "even" ? 3 : 1);

interface Odds { multipliers: Record<string, number>; maxPayout?: number }
let oddsCache: { o: Odds; t: number } | null = null;

// One tiny request per minute at most. The server owns the RTP; the page only looks the multiplier up.
function useDiceOdds(): Odds | null {
  const [odds, setOdds] = useState<Odds | null>(oddsCache ? oddsCache.o : null);
  useEffect(() => {
    if (!API_CONFIGURED) return;
    if (oddsCache && Date.now() - oddsCache.t < 60_000) { setOdds(oddsCache.o); return; }
    let dead = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (attempt: number) => {
      api("/games/dice/odds")
        .then((r: any) => {
          if (dead) return;
          if (r && r.multipliers) { oddsCache = { o: r, t: Date.now() }; setOdds(r); }
        })
        .catch(() => { if (!dead && attempt < 3) timer = setTimeout(() => load(attempt + 1), 3000 * (attempt + 1)); }); // flaky 2G: retry
    };
    load(0);
    return () => { dead = true; if (timer) clearTimeout(timer); };
  }, []);
  return odds;
}

const money = (n: number) => Math.floor(n * 100 + 1e-9) / 100; // same rounding as the server

// ---------- Web Audio (no files, created on the first tap) ----------
let actx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;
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
// One short "clack" of filtered noise: lots of these in a row sound like dice rattling.
function clack(c: AudioContext, at: number, vol: number) {
  if (!noiseBuf) {
    const len = Math.floor(c.sampleRate * 0.06);
    noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 1500 + Math.random() * 2500;
  f.Q.value = 1.2;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
  src.connect(f);
  f.connect(g);
  g.connect(c.destination);
  src.start(at);
}
const sfx = {
  rattle() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    for (let i = 0; i < 14; i++) clack(c, t + i * 0.05 + Math.random() * 0.03, 0.1 + Math.random() * 0.08);
  },
  land() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    clack(c, t, 0.22);
    clack(c, t + 0.11, 0.16);
    tone(c, 140, 70, t, 0.12, "sine", 0.1);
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

type Phase = "idle" | "rolling" | "settling";
type TextSet = (typeof TEXT)["en"];

function PickRow({ title, value, mode, locked, s, lang, onPick }: {
  title: string; value: DicePick; mode: Mode; locked: boolean; s: TextSet; lang: "en" | "am"; onPick: (p: DicePick) => void;
}) {
  return (
    <div className="dice-pick" role="group" aria-label={title}>
      <div className="dice-pick-title">{title}: <b>{pickLabel(value, lang)}</b></div>
      {mode === "easy" ? (
        <div className="grid2">
          {(["odd", "even"] as const).map((k) => (
            <button key={k} type="button" disabled={locked} aria-pressed={value === k} className={"btn" + (value === k ? "" : " ghost")} onClick={() => onPick(k)}>
              <span>{k === "odd" ? s.odd : s.even}<small className="dice-hint-s">{k === "odd" ? s.oddHint : s.evenHint}</small></span>
            </button>
          ))}
        </div>
      ) : (
        <div className="dice-faces">
          {([1, 2, 3, 4, 5, 6] as const).map((n) => (
            <button key={n} type="button" disabled={locked} aria-pressed={value === n} className={"chip tabular" + (value === n ? " on" : "")} onClick={() => onPick(n)}>{n}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function DiceGame({ amount, busy, disabled, lang, lastOut, runBet }: GameProps) {
  const s = TEXT[lang];
  const [mode, setMode] = useState<Mode>("easy");
  const [pick1, setPick1] = useState<DicePick>("odd");
  const [pick2, setPick2] = useState<DicePick>("odd");
  const [phase, setPhase] = useState<Phase>("idle");
  const [shown, setShown] = useState<any>(() => (lastOut?.game === "dice" && faceOf(lastOut.die1) && faceOf(lastOut.die2) ? lastOut : null));
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const alive = useRef(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const odds = useDiceOdds();
  const locked = disabled || busy || phase !== "idle";

  useEffect(() => {
    alive.current = true;
    try { const m = localStorage.getItem(MUTE_KEY) === "1"; mutedRef.current = m; setMuted(m); } catch { /* storage blocked */ }
    return () => { alive.current = false; timers.current.forEach(clearTimeout); };
  }, []);

  // keep the rattle going while a slow request is still in flight
  useEffect(() => {
    if (phase !== "rolling") return;
    const id = setInterval(() => { if (!mutedRef.current) sfx.rattle(); }, 750);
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

  const switchMode = (m: Mode) => {
    if (locked || m === mode) return;
    setMode(m);
    // keep the player's choice where possible: Odd -> 1, Even -> 2, and an exact number -> its Odd/Even
    const conv = (p: DicePick): DicePick => (m === "exact" ? (p === "odd" ? 1 : p === "even" ? 2 : p) : (typeof p === "number" ? (p % 2 === 1 ? "odd" : "even") : p));
    setPick1(conv(pick1));
    setPick2(conv(pick2));
  };

  const ways = faceCount(pick1) * faceCount(pick2); // out of 36
  const chancePct = Number(((ways / 36) * 100).toFixed(2));
  const waysMult = (w: number): number | null => (odds && typeof odds.multipliers[String(w)] === "number" ? odds.multipliers[String(w)] : null);
  const mult = waysMult(ways);
  let potential: number | null = null;
  if (mult !== null && amount > 0) {
    potential = money(amount * mult);
    if (odds && typeof odds.maxPayout === "number" && odds.maxPayout > 0) potential = Math.min(potential, odds.maxPayout);
  }

  const play = async () => {
    if (locked || !(amount > 0)) return;
    setPhase("rolling");
    if (!mutedRef.current) { audio(); sfx.rattle(); } // the tap is the user gesture that unlocks audio
    const t0 = Date.now();
    let r: any;
    try {
      r = await runBet("/games/dice", { amount, pick1, pick2 });
    } catch {
      r = undefined;
    }
    const left = MIN_ROLL_MS - (Date.now() - t0);
    if (left > 0) await wait(left);
    if (!alive.current) return;
    if (r && r.game === "dice" && faceOf(r.die1) && faceOf(r.die2)) {
      setShown(r);
      setPhase("settling");
      if (!mutedRef.current) sfx.land();
      await wait(SETTLE_MS);
      if (!alive.current) return;
      setPhase("idle");
      if (!mutedRef.current) { if (r.won) sfx.win(); else if (!r.push) sfx.loss(); }
    } else {
      setPhase("idle"); // error or rejected bet: the hub already shows the message
    }
  };

  // ---- derived display ----
  const d1 = shown ? Number(shown.die1) : 3;
  const d2 = shown ? Number(shown.die2) : 5;
  const outcome: "win" | "lose" | "push" | null = !shown || phase !== "idle" ? null : shown.won ? "win" : shown.push ? "push" : "lose";
  const hasPicks = !!shown && shown.pick1 !== undefined && shown.pick2 !== undefined;
  const mark1 = outcome && hasPicks ? (hits(shown.pick1, d1) ? "hit" : "miss") : undefined;
  const mark2 = outcome && hasPicks ? (hits(shown.pick2, d2) ? "hit" : "miss") : undefined;
  const easyM = waysMult(9);
  const exactM = waysMult(1);

  return (
    <div className="dice-wrap">
      <div className={"dice-stage" + (phase === "rolling" ? " rolling" : phase === "settling" ? " settling" : "") + (outcome ? " " + outcome : "")}>
        <div className="dice-bokeh" aria-hidden="true">
          <i className="b1" /><i className="b2" /><i className="b3" /><i className="b4" /><i className="b5" />
        </div>
        <div className="dice-shadow" aria-hidden="true" />
        <div className="dice-row">
          <Die face={d1} mark={mark1} />
          <Die face={d2} mark={mark2} />
        </div>
        <button type="button" className="dice-mute" onClick={toggleMute} aria-pressed={muted} aria-label={muted ? s.soundOff : s.soundOn} title={muted ? s.soundOff : s.soundOn}>
          {muted ? "🔇" : "🔊"}
        </button>
        {phase === "rolling" && <div className="dice-hint" role="status">{s.rolling}</div>}
        {phase === "idle" && !shown && <div className="dice-hint">{s.hint}</div>}
        {outcome && (
          <div className="dice-badge" role="status" aria-live="polite">
            <span>{s.rolled}</span>
            <span className="num">{d1} + {d2}</span>
            <span className={"tag " + outcome}>{outcome === "win" ? s.win : outcome === "push" ? s.push : s.lose}</span>
            {outcome === "win" && <span className="amt win">+{fmt(shown.payout)}</span>}
            {outcome === "lose" && <span className="amt lose">−{fmt(shown.bet)}</span>}
          </div>
        )}
      </div>

      <p className="dice-step">{s.step2}</p>
      <div className="dice-mode" role="group">
        <button type="button" disabled={locked} aria-pressed={mode === "easy"} className={mode === "easy" ? "on" : ""} onClick={() => switchMode("easy")}>
          <b>{s.easy}</b>
          <small>25%{easyM !== null ? ` · ${easyM.toFixed(2)}x` : ""}</small>
        </button>
        <button type="button" disabled={locked} aria-pressed={mode === "exact"} className={mode === "exact" ? "on" : ""} onClick={() => switchMode("exact")}>
          <b>{s.exact}</b>
          <small>2.78%{exactM !== null ? ` · ${exactM.toFixed(2)}x` : ""}</small>
        </button>
      </div>
      <PickRow title={s.first} value={pick1} mode={mode} locked={locked} s={s} lang={lang} onPick={setPick1} />
      <PickRow title={s.second} value={pick2} mode={mode} locked={locked} s={s} lang={lang} onPick={setPick2} />

      <div className="dice-stats">
        <div className="dice-stat">
          <span className="k">{s.chance}</span>
          <span className="v">{chancePct}%</span>
        </div>
        <div className="dice-stat">
          <span className="k">{s.multiplier}</span>
          <span className="v mult">{mult !== null ? `${mult.toFixed(2)}x` : "—"}</span>
        </div>
        <div className="dice-stat">
          <span className="k">{s.payout}</span>
          <span className="v pay">{potential !== null ? fmt(potential) : "—"}</span>
        </div>
      </div>

      <p className="dice-step">{s.step3}</p>
      <button className="btn block" disabled={locked || !(amount > 0)} onClick={play}>
        {phase === "idle" ? s.play : s.rolling}
      </button>
    </div>
  );
}
