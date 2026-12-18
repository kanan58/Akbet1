// Foxy Hot 20 sounds, synthesized with Web Audio: no audio files and no network requests, so they are instant on 2G/EDGE.
// The caller decides whether sound is muted (the shared useSfx hook in ./sfx remembers the choice on this phone).
let ac: AudioContext | null = null;

/** Create/resume the AudioContext. Call it from a tap: phones only allow sound after a user gesture. */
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
  g.gain.exponentialRampToValueAtTime(vol, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

function noise(c: AudioContext, delay: number, dur: number, vol: number, kind: BiquadFilterType, freq: number) {
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = kind;
  f.frequency.value = freq;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(f);
  f.connect(g);
  g.connect(c.destination);
  src.start(c.currentTime + delay);
}

/** One tick of the spinning reels (call it on an interval while they spin). */
export function tick() {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 1150, 850, 0, 0.025, "square", 0.012);
}

/** A reel stops: a muted clack, a little higher on every reel so the five stops walk up the scale. */
export function stop(reel: number) {
  const c = unlockAudio();
  if (!c) return;
  noise(c, 0, 0.05, 0.22, "lowpass", 900);
  tone(c, 190 + reel * 22, 110, 0, 0.1, "triangle", 0.08);
  tone(c, 1500 + reel * 90, 1500 + reel * 90, 0, 0.03, "square", 0.018);
}

/** The fox Wild helped to complete a win: a bright rising spark. */
export function wild() {
  const c = unlockAudio();
  if (!c) return;
  noise(c, 0, 0.18, 0.07, "highpass", 6000);
  [1568, 2093, 2637, 3136].forEach((f, i) => tone(c, f, f, i * 0.06, 0.12, "triangle", 0.045));
}

/** Payline win chime: a short arpeggio, longer when more lines pay. */
export function line(n: number) {
  const c = unlockAudio();
  if (!c) return;
  const notes = [659, 784, 988, 1319];
  notes.slice(0, Math.max(2, Math.min(4, 1 + Math.ceil(n / 2)))).forEach((f, i) => tone(c, f, f, 0.05 + i * 0.09, 0.2, "triangle", 0.06));
}

/** Big win (10x the stake or more): a rising fanfare ending in a held chord. */
export function big() {
  const c = unlockAudio();
  if (!c) return;
  [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(c, f, f, i * 0.11, 0.16, "triangle", 0.065));
  [1047, 1319, 1568].forEach((f) => tone(c, f, f, 0.8, 0.6, "sine", 0.045));
  noise(c, 0.8, 0.4, 0.05, "highpass", 5000);
}

/** Some of the stake came back but less than the stake: one neutral tick, no celebration. */
export function soft() {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 520, 520, 0, 0.08, "sine", 0.03);
}

export function error() {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 120, 90, 0, 0.3, "sawtooth", 0.04);
}
