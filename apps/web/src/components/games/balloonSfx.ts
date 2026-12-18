// Balloon sounds, synthesized with Web Audio (no audio files to download). The caller decides whether sound is muted.
let ac: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;

export function unlock(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!ac && C) ac = new C();
    if (ac?.state === "suspended") void ac.resume();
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

function tone(c: AudioContext, f0: number, f1: number, delay: number, dur: number, type: OscillatorType, vol: number) {
  const at = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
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

function hiss(c: AudioContext, delay: number, dur: number, f0: number, f1: number, q: number, vol: number, type: BiquadFilterType = "bandpass") {
  const at = c.currentTime + delay, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise(c);
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, at);
  f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + Math.min(0.03, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(at);
  src.stop(at + dur + 0.02);
}

const run = (f: (c: AudioContext) => void) => {
  const c = unlock();
  if (c) try { f(c); } catch { /* audio unavailable */ }
};

/** Air pump: a hiss whose pitch rises as the balloon fills (progress 0 - 1) and a soft piston thump. */
export const pump = (progress: number) => run((c) => {
  const p = Math.max(0, Math.min(1, progress));
  hiss(c, 0, 0.26, 900 + 1800 * p, 1600 + 3200 * p, 1.2, 0.16);
  tone(c, 95, 60, 0, 0.09, "sine", 0.14);
  tone(c, 220 + 520 * p, 300 + 760 * p, 0.05, 0.2, "triangle", 0.035);
});

/** Rubber under strain: a thin squeak that gets higher and more nervous the fuller the balloon is. */
export const creak = (progress: number) => run((c) => {
  const p = Math.max(0, Math.min(1, progress));
  tone(c, 760 + 700 * p, 980 + 900 * p, 0.12, 0.16, "sawtooth", 0.018);
});

export const tick = () => run((c) => tone(c, 660, 880, 0, 0.07, "square", 0.04));

/** Cash-out: a bright rising chime. */
export const cash = () => run((c) => {
  [523, 659, 784, 1046].forEach((f, i) => tone(c, f, f, i * 0.08, 0.22, "triangle", 0.12));
  tone(c, 1568, 2093, 0.32, 0.26, "sine", 0.07);
});

/** Pop: a sharp crack, a low thump and a short burst of air. */
export const pop = () => run((c) => {
  hiss(c, 0, 0.18, 6000, 700, 0.6, 0.5, "highpass");
  tone(c, 1400, 90, 0, 0.1, "square", 0.1);
  tone(c, 140, 40, 0, 0.35, "sine", 0.28);
  hiss(c, 0.04, 0.5, 2400, 160, 0.8, 0.22, "lowpass");
});
