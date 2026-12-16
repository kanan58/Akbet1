// Rock Paper Scissors sounds, synthesized with Web Audio (no audio files). The caller decides whether sound is muted.
let ac: AudioContext | null = null;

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
  g.gain.exponentialRampToValueAtTime(vol, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** Arcade drum roll while the answer is on its way: ticks that speed up, with a soft drum thump on every 4th tick. Returns a stop function. */
export function roll(): () => void {
  const c = unlockAudio();
  if (!c) return () => {};
  let n = 0, delay = 120, stopped = false;
  let id: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    if (stopped) return;
    n++;
    tone(c, 700 + Math.min(n, 30) * 16, 520, 0, 0.03, "square", 0.022);
    if (n % 4 === 0) tone(c, 130, 62, 0, 0.1, "sine", 0.08);
    delay = Math.max(52, delay * 0.95);
    id = setTimeout(step, delay);
  };
  step();
  return () => { stopped = true; if (id) clearTimeout(id); };
}

/** The slowing ticks while the ring lands. `delays` are the gaps in ms, so the sound follows the hand changes. */
export function settle(delays: number[]) {
  const c = unlockAudio();
  if (!c) return;
  let t = 0;
  delays.forEach((d, i) => { t += d / 1000; tone(c, 980 - i * 55, 760 - i * 40, t, 0.045, "square", 0.028); });
}

/** The hand locks onto the house pick. */
export function lock() {
  const c = unlockAudio();
  if (c) { tone(c, 220, 60, 0, 0.14, "sine", 0.13); tone(c, 1400, 900, 0, 0.05, "square", 0.03); }
}

/** Win: upbeat rising chime. */
export function win() {
  const c = unlockAudio();
  if (!c) return;
  [523, 659, 784, 1047, 1319].forEach((f, i) => tone(c, f, f, 0.02 + i * 0.07, 0.22, "triangle", 0.09));
  tone(c, 2093, 2093, 0.4, 0.4, "sine", 0.035);
}

/** Tie: neutral two-tone. */
export function tie() {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 440, 440, 0.02, 0.16, "triangle", 0.07);
  tone(c, 440, 440, 0.2, 0.2, "triangle", 0.06);
}

/** Loss: low buzz. */
export function loss() {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 150, 70, 0.02, 0.4, "sawtooth", 0.08);
  tone(c, 90, 50, 0.02, 0.4, "square", 0.05);
}

export function chip() {
  const c = unlockAudio();
  if (c) tone(c, 900, 900, 0, 0.03, "square", 0.03);
}
