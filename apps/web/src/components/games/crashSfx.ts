// Crash sound, synthesized with Web Audio (no audio files, nothing to download). The caller owns the mute choice (sfx.tsx useSfx)
// and mirrors it here with setMuted(). A tap unlocks the audio engine on phones; call unlock() from a click handler.
export type CrashSound = "launch" | "chime" | "cashout" | "crash";

let ac: AudioContext | null = null;
let muted = false;
let noiseBuf: AudioBuffer | null = null;

interface Engine { o1: OscillatorNode; o2: OscillatorNode; lp: BiquadFilterNode; g: GainNode; ns: AudioBufferSourceNode; bp: BiquadFilterNode; ng: GainNode; at: number }
let eng: Engine | null = null;

export function unlock(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!ac && C) ac = new C();
    if (ac && ac.state === "suspended") void ac.resume();
    return ac;
  } catch {
    return null;
  }
}

function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}

function tone(c: AudioContext, f0: number, f1: number, at: number, dur: number, type: OscillatorType, vol: number) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.03);
}

function burst(c: AudioContext, at: number, dur: number, f0: number, f1: number, vol: number) {
  const src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise(c);
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(f0, at);
  lp.frequency.exponentialRampToValueAtTime(Math.max(40, f1), at + dur);
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(lp).connect(g).connect(c.destination);
  src.start(at);
  src.stop(at + dur + 0.02);
}

const SOUNDS: Record<CrashSound, (c: AudioContext, step: number) => void> = {
  // lift-off whoosh
  launch: (c) => {
    const t = c.currentTime;
    tone(c, 140, 820, t, 0.38, "sawtooth", 0.06);
    burst(c, t, 0.5, 400, 3200, 0.12);
  },
  // milestone chime: higher for each milestone (2x, 5x, 10x, 50x, 100x)
  chime: (c, step) => {
    const t = c.currentTime, base = 659 * Math.pow(1.122, Math.min(step, 6) * 2);
    tone(c, base, base, t, 0.18, "triangle", 0.12);
    tone(c, base * 1.5, base * 1.5, t + 0.09, 0.24, "triangle", 0.1);
    tone(c, base * 2, base * 2, t + 0.18, 0.3, "sine", 0.07);
  },
  // cash-out success: rising arpeggio and a coin ping
  cashout: (c) => {
    const t = c.currentTime;
    [523, 659, 784, 1046].forEach((f, i) => tone(c, f, f, t + i * 0.075, 0.2, "triangle", 0.13));
    tone(c, 1568, 2093, t + 0.3, 0.25, "sine", 0.08);
  },
  // explosive impact: crack, low thump, rumbling noise
  crash: (c) => {
    const t = c.currentTime;
    tone(c, 900, 60, t, 0.14, "square", 0.09);
    tone(c, 170, 32, t, 0.7, "sawtooth", 0.2);
    burst(c, t, 0.9, 2400, 120, 0.42);
  },
};

export function sound(name: CrashSound, step = 0): void {
  if (muted) return;
  const c = unlock();
  if (c) try { SOUNDS[name](c, step); } catch { /* audio unavailable */ }
}

// ---------------------------------------------------------------- engine roar (pitch and loudness follow the multiplier)
export function engineStart(): void {
  if (muted || eng) return;
  const c = unlock();
  if (!c) return;
  try {
    const o1 = c.createOscillator(), o2 = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
    o1.type = "sawtooth"; o2.type = "square";
    o1.frequency.value = 62; o2.frequency.value = 31;
    o2.detune.value = 9;
    lp.type = "lowpass"; lp.frequency.value = 420; lp.Q.value = 2.5;
    g.gain.value = 0.0001;
    o1.connect(lp); o2.connect(lp); lp.connect(g).connect(c.destination);
    const ns = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
    ns.buffer = noise(c); ns.loop = true;
    bp.type = "bandpass"; bp.frequency.value = 700; bp.Q.value = 0.7;
    ng.gain.value = 0.0001;
    ns.connect(bp).connect(ng).connect(c.destination);
    const t = c.currentTime;
    g.gain.setTargetAtTime(0.06, t, 0.15);
    ng.gain.setTargetAtTime(0.03, t, 0.15);
    o1.start(); o2.start(); ns.start();
    eng = { o1, o2, lp, g, ns, bp, ng, at: 0 };
  } catch {
    eng = null;
  }
}

/** Call every frame while flying; it only touches the audio graph about 16 times a second. */
export function engineSet(mult: number): void {
  if (!eng || !ac) return;
  const now = ac.currentTime;
  if (now - eng.at < 0.06) return;
  eng.at = now;
  const m = Math.max(1, mult);
  const k = Math.min(1, Math.log2(m) / 6.6);           // 0 at 1x, 1 near 100x
  const f = 62 + 150 * k + 14 * Math.log2(m);
  try {
    eng.o1.frequency.setTargetAtTime(f, now, 0.08);
    eng.o2.frequency.setTargetAtTime(f / 2, now, 0.08);
    eng.lp.frequency.setTargetAtTime(420 + 2400 * k, now, 0.1);
    eng.bp.frequency.setTargetAtTime(700 + 1800 * k, now, 0.1);
    eng.g.gain.setTargetAtTime(0.06 + 0.07 * k, now, 0.1);
    eng.ng.gain.setTargetAtTime(0.03 + 0.07 * k, now, 0.1);
  } catch { /* ignore */ }
}

export function engineStop(): void {
  const e = eng;
  eng = null;
  if (!e || !ac) return;
  try {
    const t = ac.currentTime;
    e.g.gain.cancelScheduledValues(t); e.ng.gain.cancelScheduledValues(t);
    e.g.gain.setTargetAtTime(0.0001, t, 0.04); e.ng.gain.setTargetAtTime(0.0001, t, 0.04);
    e.o1.stop(t + 0.25); e.o2.stop(t + 0.25); e.ns.stop(t + 0.25);
  } catch { /* already stopped */ }
}

export function setMuted(m: boolean): void {
  muted = m;
  if (m) engineStop();
}
export const isEngineOn = (): boolean => eng !== null;
