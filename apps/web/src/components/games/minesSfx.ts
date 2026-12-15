// Mines sounds, synthesized with Web Audio (no audio files to download). The caller decides whether sound is muted.
let ac: AudioContext | null = null;
let noise: AudioBuffer | null = null;

export function unlockAudio(): AudioContext | null {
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

function tone(c: AudioContext, f0: number, f1: number, delay: number, dur: number, type: OscillatorType, vol: number) {
  const at = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

function hush(c: AudioContext, delay: number, dur: number, vol: number, type: BiquadFilterType, freq: number) {
  if (!noise) {
    noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const at = c.currentTime + delay, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise;
  f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.03);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(at);
  src.stop(at + dur + 0.02);
}

/** Crystal chime. Every consecutive gem climbs the pentatonic scale, so a streak sounds like it is building. */
export function chime(step: number) {
  const c = unlockAudio();
  if (!c) return;
  const scale = [0, 2, 4, 7, 9];
  const n = Math.max(0, step - 1);
  const semis = Math.min(24, (scale[n % 5] ?? 0) + 12 * Math.floor(n / 5));
  const f = 659 * Math.pow(2, semis / 12);
  tone(c, f, f, 0, 0.3, "sine", 0.09);
  tone(c, f * 2, f * 2, 0, 0.2, "triangle", 0.035);
  tone(c, f * 3, f * 3, 0.02, 0.12, "sine", 0.02);
}

/** Sizzling fuse. */
export function hiss(dur = 0.3) {
  const c = unlockAudio();
  if (c) hush(c, 0, dur, 0.05, "highpass", 3500);
}

/** Fuse hiss, then the explosion. */
export function boom() {
  const c = unlockAudio();
  if (!c) return;
  hush(c, 0, 0.24, 0.05, "highpass", 3500);
  tone(c, 150, 36, 0.24, 0.42, "sawtooth", 0.16);
  hush(c, 0.24, 0.55, 0.3, "lowpass", 700);
}

/** Cash-out fanfare. */
export function cash() {
  const c = unlockAudio();
  if (!c) return;
  [523, 659, 784, 1047, 1319].forEach((f, i) => tone(c, f, f, i * 0.07, 0.24, "triangle", 0.09));
  tone(c, 2093, 2093, 0.4, 0.45, "sine", 0.035);
}

export function tick() {
  const c = unlockAudio();
  if (c) tone(c, 900, 900, 0, 0.03, "square", 0.03);
}

export function start() {
  const c = unlockAudio();
  if (c) tone(c, 520, 340, 0, 0.07, "square", 0.04);
}
