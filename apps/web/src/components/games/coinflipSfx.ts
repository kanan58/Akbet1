// Coinflip sounds, synthesized with Web Audio: no audio files and no network requests, so they are instant on 2G/EDGE.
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
  g.gain.exponentialRampToValueAtTime(vol, at + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** A short filtered noise burst (the "click" of a chip or the "tss" of a toss). */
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

/** Metal "clink": a few inharmonic partials with fast decay sound like a coin. */
function clink(c: AudioContext, delay: number, f: number, vol: number) {
  const partials: Array<[number, number, number]> = [[1, 1, 0.16], [2.76, 0.55, 0.11], [5.4, 0.3, 0.07]];
  for (const [m, g, d] of partials) {
    const hz = Math.min(f * m, 11000);
    tone(c, hz, hz, delay, d, "sine", vol * g);
  }
}

/** Chip tap (10 / 50 / 100 / 500): a crisp click-clack. */
export function chip() {
  const c = unlockAudio();
  if (!c) return;
  noise(c, 0, 0.035, 0.28, "bandpass", 3400);
  tone(c, 1900, 1300, 0, 0.03, "triangle", 0.05);
  tone(c, 1500, 1100, 0.045, 0.03, "triangle", 0.04);
}

/** Heads / Tails toggle: a lighter tap. */
export function side() {
  const c = unlockAudio();
  if (!c) return;
  noise(c, 0, 0.03, 0.2, "highpass", 4000);
  tone(c, 720, 980, 0, 0.06, "triangle", 0.06);
}

/** The toss and the spin: a whoosh, then rhythmic metallic ticks until the answer arrives. Returns a stop function. */
export function flip(): () => void {
  const c = unlockAudio();
  if (!c) return () => {};
  noise(c, 0, 0.2, 0.18, "highpass", 2500);
  tone(c, 300, 900, 0, 0.2, "sine", 0.03);
  let n = 0, stopped = false;
  let id: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    if (stopped || n >= 70) return; // safety stop so a stuck request never ticks forever
    n++;
    clink(c, 0, 2100 + (n % 2) * 350, 0.03);
    tone(c, 160, 110, 0, 0.03, "sine", 0.03);
    id = setTimeout(step, Math.max(70, 140 - n * 3));
  };
  id = setTimeout(step, 150);
  return () => { stopped = true; if (id) clearTimeout(id); };
}

/** Win: the coin settles with a bright metallic ring, then a celebratory chime. */
export function win() {
  const c = unlockAudio();
  if (!c) return;
  clink(c, 0, 1900, 0.09);
  clink(c, 0.09, 1500, 0.06);
  clink(c, 0.2, 2600, 0.07);
  [1047, 1319, 1568, 2093].forEach((f, i) => tone(c, f, f, 0.22 + i * 0.08, 0.3, "triangle", 0.07));
  tone(c, 3136, 3136, 0.55, 0.5, "sine", 0.03);
}

/** Loss: the coin settles, then a short muted low tone. */
export function lose() {
  const c = unlockAudio();
  if (!c) return;
  clink(c, 0, 1500, 0.05);
  tone(c, 196, 130, 0.18, 0.32, "sine", 0.09);
  tone(c, 98, 70, 0.18, 0.3, "sine", 0.05);
}
