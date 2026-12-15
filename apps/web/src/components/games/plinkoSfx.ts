// Plinko sounds, synthesized with Web Audio (no audio files to download). The caller decides whether sound is muted.
let ac: AudioContext | null = null;
let lastPlink = 0;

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

/** Peg "plink": higher towards the bottom rows, a little random so a stream of balls sounds alive. Throttled for rapid drops. */
export function plink(row: number, rows: number) {
  const c = unlockAudio();
  if (!c) return;
  const now = c.currentTime;
  if (now - lastPlink < 0.03) return;
  lastPlink = now;
  const f = 640 + (row / Math.max(1, rows)) * 520 + Math.random() * 60;
  tone(c, f, f * 0.92, 0, 0.07, "triangle", 0.05);
  tone(c, f * 2.01, f * 1.9, 0, 0.04, "sine", 0.018);
}

/** Landing: soft thud, then a chime that grows with the multiplier. level 0 = under 1x, 1 = win, 2 = big, 3 = jackpot. */
export function land(level: number) {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 170, 70, 0, 0.13, "sine", 0.12);
  if (level === 1) {
    tone(c, 784, 784, 0.05, 0.12, "triangle", 0.07);
    tone(c, 1175, 1175, 0.13, 0.18, "triangle", 0.07);
  } else if (level >= 2) {
    const notes = level === 3 ? [523, 659, 784, 1047, 1319, 1568] : [523, 659, 784, 1047];
    notes.forEach((f, i) => tone(c, f, f, 0.04 + i * 0.07, 0.22, "triangle", 0.09));
    tone(c, 2093, 2093, 0.04 + notes.length * 0.07, 0.5, "sine", 0.04);
  }
}

/** Soft click for the drop button. */
export function drop() {
  const c = unlockAudio();
  if (c) tone(c, 520, 300, 0, 0.07, "square", 0.04);
}
