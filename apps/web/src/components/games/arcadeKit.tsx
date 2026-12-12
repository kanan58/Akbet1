"use client";
// Shared pieces for the arcade screens (Mines, Hi-Lo, Limbo): a tiny Web Audio synth with a mute toggle, and the
// "Verify fairness" panel that calls GET /games/verify/:roundId. No audio files, no images: everything is generated.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { api } from "../../lib/firebase";

export type Lang = "en" | "am";

// ---------------------------------------------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------------------------------------------
const MUTE_KEY = "akbet.arcade.muted";
let muted = false;
let mutedLoaded = false;
const listeners = new Set<() => void>();

function loadMuted(): void {
  if (mutedLoaded) return;
  mutedLoaded = true;
  try { muted = window.localStorage.getItem(MUTE_KEY) === "1"; } catch { /* storage blocked: stay unmuted */ }
}
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const getMuted = (): boolean => { loadMuted(); return muted; };
const getServerMuted = (): boolean => false;

export function setMuted(v: boolean): void {
  loadMuted();
  muted = v;
  try { window.localStorage.setItem(MUTE_KEY, v ? "1" : "0"); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

let ac: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ac) {
    const C: typeof AudioContext | undefined = window.AudioContext || (window as any).webkitAudioContext;
    if (!C) return null;
    try { ac = new C(); } catch { return null; }
  }
  if (ac.state === "suspended") ac.resume().catch(() => {});
  return ac;
}

function tone(c: AudioContext, at: number, freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.03);
}

function noise(c: AudioContext, at: number, dur: number, vol: number, cutoff: number, kind: BiquadFilterType): void {
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = kind;
  f.frequency.value = cutoff;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f);
  f.connect(g);
  g.connect(c.destination);
  src.start(at);
}

export type SfxName = "tap" | "gem" | "boom" | "win" | "lose" | "cash" | "flip" | "tick";

// Pentatonic ladder so each safe Mines tile sounds a little higher than the last.
const LADDER = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];

export function playSfx(name: SfxName, n = 0): void {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.005;
  switch (name) {
    case "tap": tone(c, t, 420, 0.05, "square", 0.05); break;
    case "tick": tone(c, t, 900, 0.03, "square", 0.03); break;
    case "gem": {
      const f = LADDER[Math.min(LADDER.length - 1, Math.max(0, n - 1))] ?? LADDER[0]!;
      tone(c, t, f, 0.16, "triangle", 0.12);
      tone(c, t + 0.07, f * 1.5, 0.14, "sine", 0.06);
      break;
    }
    case "boom":
      noise(c, t, 0.45, 0.35, 500, "lowpass");
      tone(c, t, 150, 0.4, "sawtooth", 0.14, 40);
      break;
    case "win":
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, t + i * 0.08, f, 0.2, "triangle", 0.12));
      break;
    case "cash":
      tone(c, t, 988, 0.08, "square", 0.07);
      tone(c, t + 0.08, 1318.5, 0.22, "square", 0.07);
      break;
    case "lose":
      tone(c, t, 330, 0.18, "sawtooth", 0.09, 200);
      tone(c, t + 0.16, 220, 0.3, "sawtooth", 0.09, 110);
      break;
    case "flip":
      noise(c, t, 0.09, 0.18, 2500, "highpass");
      break;
  }
}

/** Sound state shared by every arcade screen (one mute switch, remembered in this browser). */
export function useSfx() {
  const isMuted = useSyncExternalStore(subscribe, getMuted, getServerMuted);
  const play = useCallback((name: SfxName, n?: number) => { if (!getMuted()) playSfx(name, n); }, []);
  const toggle = useCallback(() => setMuted(!getMuted()), []);
  return { muted: isMuted, play, toggle };
}

const KIT_TEXT: Record<Lang, Record<string, string>> = {
  en: {
    soundOn: "Sound on", soundOff: "Sound off",
    verify: "Verify fairness", checking: "Checking…",
    verified: "Verified", failed: "Could not verify this round",
    proof: "Proof signature", recomputed: "Outcome recomputed from seed",
    valid: "valid", invalid: "invalid", legacy: "n/a (older round)", round: "Round",
  },
  am: {
    soundOn: "ድምፅ በርቷል", soundOff: "ድምፅ ጠፍቷል",
    verify: "ፍትሃዊነትን አረጋግጥ", checking: "በመፈተሽ ላይ…",
    verified: "ተረጋግጧል", failed: "ይህን ዙር ማረጋገጥ አልተቻለም",
    proof: "የማረጋገጫ ፊርማ", recomputed: "ውጤቱ ከዘሩ እንደገና ተሰልቷል",
    valid: "ትክክል", invalid: "ትክክል አይደለም", legacy: "የለም (የቆየ ዙር)", round: "ዙር",
  },
};

export function SoundToggle({ lang }: { lang: Lang }) {
  const { muted: isMuted, toggle } = useSfx();
  const k = KIT_TEXT[lang];
  const label = isMuted ? k.soundOff : k.soundOn;
  return (
    <button type="button" className={"snd-btn" + (isMuted ? " off" : "")} onClick={toggle} aria-pressed={isMuted} aria-label={label} title={label}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path d="M3 9.5v5h3.6L12 19V5L6.6 9.5H3z" fill="currentColor" />
        {isMuted ? (
          <path d="M15.5 9.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        ) : (
          <path d="M15.5 8.5a5 5 0 010 7m2.5-9.5a8.5 8.5 0 010 12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        )}
      </svg>
    </button>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Fairness check (GET /games/verify/:roundId). The server re-derives the outcome from the revealed seed and
// checks the HMAC proof; this panel only shows what the server says.
// ---------------------------------------------------------------------------------------------------------------
interface VerifyResult {
  verified?: boolean;
  proofValid?: boolean;
  outcomeRecomputed?: boolean | null;
}

export function VerifyPanel({ roundId, lang }: { roundId: string; lang: Lang }) {
  const k = KIT_TEXT[lang];
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [res, setRes] = useState<VerifyResult | null>(null);

  useEffect(() => { setState("idle"); setRes(null); }, [roundId]);

  const run = () => {
    if (!roundId || state === "busy") return;
    setState("busy");
    api(`/games/verify/${encodeURIComponent(roundId)}`)
      .then((r: VerifyResult) => { setRes(r); setState("done"); })
      .catch(() => setState("error"));
  };

  if (!roundId) return null;
  const mark = (v: boolean | null | undefined) => (v === null || v === undefined ? k.legacy : v ? `✓ ${k.valid}` : `✗ ${k.invalid}`);

  return (
    <div className="vf">
      <button type="button" className="btn small ghost" disabled={state === "busy"} onClick={run}>
        🔍 {state === "busy" ? k.checking : k.verify}
      </button>
      {state === "error" && <p className="vf-line bad">{k.failed}</p>}
      {state === "done" && res && (
        <div className="vf-res">
          <b className={res.verified ? "ok" : "bad"}>{res.verified ? `✓ ${k.verified}` : `✗ ${k.failed}`}</b>
          <div className="vf-line"><span>{k.proof}</span><b>{mark(res.proofValid)}</b></div>
          <div className="vf-line"><span>{k.recomputed}</span><b>{mark(res.outcomeRecomputed)}</b></div>
        </div>
      )}
    </div>
  );
}
