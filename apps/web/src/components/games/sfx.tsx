"use client";
// Sound for Mines, Limbo, Hi-Lo and Rock Paper Scissors: Web Audio synthesis (no audio files) and a mute button.
import { useCallback, useEffect, useRef, useState } from "react";
import "./batch1.css";

type Lang = "en" | "am";

// ---------- Web Audio synthesis: nothing to download ----------
export type SfxName = "tap" | "gem" | "boom" | "win" | "lose" | "push" | "tick" | "deal" | "chime" | "bust" | "fanfare" | "whoosh" | "thud";

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const C = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx && ctx.state === "suspended") void ctx.resume(); // a tap is the user gesture that unlocks audio
    return ctx;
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
  g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.03);
}

function rumble(c: AudioContext, at: number, dur: number, vol: number) {
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 500;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(lp);
  lp.connect(g);
  g.connect(c.destination);
  src.start(at);
}

function flick(c: AudioContext, at: number) {
  const len = Math.max(1, Math.floor(c.sampleRate * 0.07));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2800;
  const g = c.createGain();
  g.gain.value = 0.35;
  src.connect(bp);
  bp.connect(g);
  g.connect(c.destination);
  src.start(at);
}

const SFX: Record<SfxName, (c: AudioContext, step: number) => void> = {
  tap: (c) => tone(c, 520, 420, c.currentTime, 0.06, "square", 0.05),
  tick: (c) => tone(c, 900, 900, c.currentTime, 0.025, "square", 0.03),
  // each safe gem in a row sounds a little higher
  gem: (c, step) => {
    const f = 520 * Math.pow(1.07, Math.min(step, 14));
    tone(c, f, f * 1.5, c.currentTime, 0.14, "triangle", 0.13);
  },
  boom: (c) => {
    const t = c.currentTime;
    tone(c, 160, 40, t, 0.4, "sawtooth", 0.18);
    rumble(c, t, 0.45, 0.3);
  },
  win: (c) => {
    const t = c.currentTime;
    [523, 659, 784, 1046].forEach((f, i) => tone(c, f, f, t + i * 0.09, 0.2, "triangle", 0.14));
  },
  lose: (c) => {
    const t = c.currentTime;
    tone(c, 330, 220, t, 0.22, "sawtooth", 0.08);
    tone(c, 247, 147, t + 0.16, 0.3, "sawtooth", 0.08);
  },
  push: (c) => {
    const t = c.currentTime;
    tone(c, 440, 440, t, 0.12, "triangle", 0.1);
    tone(c, 440, 440, t + 0.15, 0.12, "triangle", 0.1);
  },
  // casino table sounds (Hi-Lo): card flick, bell for a correct guess, bust, cash-out fanfare
  deal: (c) => { flick(c, c.currentTime); tone(c, 240, 160, c.currentTime, 0.05, "triangle", 0.06); },
  chime: (c, step) => {
    const t = c.currentTime, f = 988 * Math.pow(1.05, Math.min(step, 12));
    tone(c, f, f, t, 0.4, "sine", 0.12);
    tone(c, f * 1.5, f * 1.5, t + 0.07, 0.45, "sine", 0.09);
    tone(c, f * 2, f * 2, t + 0.14, 0.5, "sine", 0.06);
  },
  bust: (c) => {
    const t = c.currentTime;
    tone(c, 196, 92, t, 0.5, "sawtooth", 0.1);
    tone(c, 147, 70, t + 0.12, 0.55, "square", 0.05);
    rumble(c, t, 0.3, 0.12);
  },
  fanfare: (c) => {
    const t = c.currentTime;
    [523, 659, 784, 1046, 1318].forEach((f, i) => tone(c, f, f, t + i * 0.09, 0.24, "triangle", 0.13));
    [1046, 1318, 1568].forEach((f) => tone(c, f, f, t + 0.5, 0.7, "sine", 0.09));
  },
  // Limbo rocket: a rising filtered-noise whoosh with a low engine tone under it, and a low thud for a miss
  whoosh: (c) => {
    const t = c.currentTime, dur = 1.1;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * Math.pow(i / len, 0.6));
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(220, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + dur);
    const g = c.createGain();
    g.gain.value = 0.3;
    src.connect(bp);
    bp.connect(g);
    g.connect(c.destination);
    src.start(t);
    tone(c, 90, 220, t, dur * 0.8, "sawtooth", 0.03);
  },
  thud: (c) => {
    const t = c.currentTime;
    tone(c, 110, 42, t, 0.28, "sine", 0.2);
    rumble(c, t, 0.18, 0.16);
  },
};

const MUTE_KEY = "akbet.batch1.mute";

/** Sound hook. play() does nothing while muted; the choice is remembered on this phone. */
export function useSfx() {
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  useEffect(() => {
    try {
      const m = localStorage.getItem(MUTE_KEY) === "1";
      mutedRef.current = m;
      setMuted(m);
    } catch { /* storage blocked */ }
    // Phones only allow sound after a tap. Unlock the audio engine on the first tap anywhere, so the first
    // result sound (which plays after the server answers) is not blocked.
    const unlock = () => { audio(); };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);
  const toggle = useCallback(() => {
    const m = !mutedRef.current;
    mutedRef.current = m;
    setMuted(m);
    try { localStorage.setItem(MUTE_KEY, m ? "1" : "0"); } catch { /* storage blocked */ }
    if (!m) { const c = audio(); if (c) SFX.tap(c, 0); }
  }, []);
  const play = useCallback((name: SfxName, step = 0) => {
    if (mutedRef.current) return;
    const c = audio();
    if (c) SFX[name](c, step);
  }, []);
  return { muted, toggle, play };
}

const KIT: Record<Lang, Record<string, string>> = {
  en: { soundOn: "Sound on", soundOff: "Sound off" },
  am: { soundOn: "ድምፅ ክፍት", soundOff: "ድምፅ ዝግ" },
};

/** Speaker icon (inline SVG) that mutes and unmutes the game sounds. */
export function SfxToggle({ muted, onToggle, lang }: { muted: boolean; onToggle: () => void; lang: Lang }) {
  const label = muted ? KIT[lang].soundOff : KIT[lang].soundOn;
  return (
    <button type="button" className="b1-mute" onClick={onToggle} aria-pressed={muted} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none" />
        {muted ? <path d="M17 9l5 6M22 9l-5 6" /> : <path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12" />}
      </svg>
    </button>
  );
}
