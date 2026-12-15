// Retro sounds for Tank, synthesized with Web Audio (no audio files). The caller decides whether sound is muted.
export type TankSound = "shoot" | "steel" | "brick" | "hit" | "boom" | "power" | "life" | "bones" | "clear" | "over" | "bomb";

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

function beep(c: AudioContext, f0: number, f1: number, delay: number, dur: number, type: OscillatorType, vol: number) {
  const at = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  g.gain.setValueAtTime(vol, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur);
}

function crunch(c: AudioContext, dur: number, cut: number, vol: number) {
  if (!noise) {
    noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise;
  lp.type = "lowpass";
  lp.frequency.value = cut;
  g.gain.setValueAtTime(vol, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
  src.connect(lp).connect(g).connect(c.destination);
  src.start();
  src.stop(c.currentTime + dur);
}

const arpeggio = (c: AudioContext, notes: number[], gap: number) => notes.forEach((f, i) => beep(c, f, f, i * gap, gap * 1.6, "square", 0.05));

const SOUNDS: Record<TankSound, (c: AudioContext) => void> = {
  shoot: (c) => beep(c, 700, 160, 0, 0.09, "square", 0.05),
  steel: (c) => beep(c, 1500, 1200, 0, 0.05, "square", 0.04),
  brick: (c) => crunch(c, 0.12, 1800, 0.14),
  hit: (c) => { beep(c, 300, 90, 0, 0.12, "sawtooth", 0.08); crunch(c, 0.07, 3000, 0.08); },
  boom: (c) => { crunch(c, 0.45, 700, 0.35); beep(c, 130, 35, 0, 0.35, "sawtooth", 0.12); },
  power: (c) => arpeggio(c, [440, 660, 880, 1320], 0.06),
  life: (c) => arpeggio(c, [523, 659, 784, 1047, 1319], 0.08),
  bones: (c) => arpeggio(c, [988, 740], 0.05),
  clear: (c) => arpeggio(c, [523, 659, 784, 1047, 784, 1047], 0.1),
  over: (c) => arpeggio(c, [392, 330, 262, 196], 0.18),
  bomb: (c) => { crunch(c, 0.8, 1200, 0.4); beep(c, 900, 60, 0, 0.6, "sawtooth", 0.1); },
};

export function sound(name: TankSound) {
  const c = unlockAudio();
  if (c) try { SOUNDS[name](c); } catch { /* audio unavailable */ }
}
