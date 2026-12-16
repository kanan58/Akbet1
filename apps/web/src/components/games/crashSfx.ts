// Crash sounds, synthesized with Web Audio (no audio files to download). The caller decides whether sound is muted.
let ac: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;
let roar: { o1: OscillatorNode; o2: OscillatorNode; src: AudioBufferSourceNode; lp: BiquadFilterNode; g: GainNode } | null = null;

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
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.03);
}

/** Engine roar: a low saw + filtered noise. Call roarSet() as the multiplier climbs. */
export function roarStart() {
  const c = unlockAudio();
  if (!c || roar) return;
  const o1 = c.createOscillator(), o2 = c.createOscillator(), src = c.createBufferSource();
  const lp = c.createBiquadFilter(), g = c.createGain(), og = c.createGain(), ng = c.createGain();
  o1.type = "sawtooth"; o2.type = "square"; o1.frequency.value = 58; o2.frequency.value = 29;
  src.buffer = noise(c); src.loop = true;
  lp.type = "lowpass"; lp.frequency.value = 420; lp.Q.value = 0.9;
  og.gain.value = 0.5; ng.gain.value = 0.9;
  g.gain.setValueAtTime(0.0001, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.05, c.currentTime + 0.35);
  o1.connect(og); o2.connect(og); src.connect(ng); og.connect(lp); ng.connect(lp); lp.connect(g).connect(c.destination);
  o1.start(); o2.start(); src.start();
  roar = { o1, o2, src, lp, g };
}

export function roarSet(mult: number) {
  if (!roar || !ac) return;
  const k = Math.min(1, Math.log(Math.max(1, mult)) / Math.log(60)), now = ac.currentTime;
  roar.o1.frequency.setTargetAtTime(58 + k * 170, now, 0.1);
  roar.o2.frequency.setTargetAtTime(29 + k * 85, now, 0.1);
  roar.lp.frequency.setTargetAtTime(420 + k * 2300, now, 0.1);
  roar.g.gain.setTargetAtTime(0.05 + k * 0.04, now, 0.1);
}

export function roarStop() {
  if (!roar || !ac) { roar = null; return; }
  const r = roar, now = ac.currentTime;
  roar = null;
  try {
    r.g.gain.cancelScheduledValues(now);
    r.g.gain.setTargetAtTime(0.0001, now, 0.05);
    r.o1.stop(now + 0.3); r.o2.stop(now + 0.3); r.src.stop(now + 0.3);
  } catch { /* already stopped */ }
}

/** Milestone chime (2x, 5x, 10x, 50x, 100x): a rising arpeggio, longer for bigger milestones. */
export function chime(level: number) {
  const c = unlockAudio();
  if (!c) return;
  const base = 523.25 * Math.pow(1.122, level * 2);
  const notes = 2 + Math.min(3, level);
  for (let i = 0; i < notes; i++) tone(c, base * Math.pow(1.26, i), base * Math.pow(1.26, i), i * 0.07, 0.22, "triangle", 0.07);
}

/** Cash-out success: bright coin arpeggio. */
export function cashout() {
  const c = unlockAudio();
  if (!c) return;
  [880, 1108, 1318, 1760].forEach((f, i) => tone(c, f, f, i * 0.07, 0.2, "sine", 0.09));
  tone(c, 1760, 1760, 0.3, 0.35, "triangle", 0.05);
}

/** Crash: noise burst sweeping down plus a sub thump. */
export function explode() {
  const c = unlockAudio();
  if (!c) return;
  const at = c.currentTime, src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise(c);
  lp.type = "lowpass"; lp.frequency.setValueAtTime(3200, at); lp.frequency.exponentialRampToValueAtTime(120, at + 0.7);
  g.gain.setValueAtTime(0.28, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.8);
  src.connect(lp).connect(g).connect(c.destination);
  src.start(at); src.stop(at + 0.85);
  tone(c, 140, 38, 0, 0.5, "sine", 0.35);
}

export function tick() {
  const c = unlockAudio();
  if (c) tone(c, 660, 760, 0, 0.06, "triangle", 0.05);
}
