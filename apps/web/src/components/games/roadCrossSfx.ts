// Road Cross sounds, synthesized with Web Audio (no audio files to download). The caller decides whether sound is muted.
let ac: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;
let hum: { src: AudioBufferSourceNode; g: GainNode } | null = null;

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

/** A hop: a short rising blip, a little higher on every lane. */
export function hop(lane: number) {
  const c = unlockAudio();
  if (!c) return;
  const f = 300 + Math.min(20, lane) * 22;
  tone(c, f, f * 1.5, 0, 0.1, "square", 0.05);
  tone(c, f * 2, f * 2.2, 0.05, 0.07, "triangle", 0.04);
}

/** A car passing: band-passed noise sweeping up and away. */
export function whoosh() {
  const c = unlockAudio();
  if (!c) return;
  const at = c.currentTime, src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise(c);
  bp.type = "bandpass"; bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(380, at); bp.frequency.exponentialRampToValueAtTime(1900, at + 0.22); bp.frequency.exponentialRampToValueAtTime(420, at + 0.5);
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.09, at + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
  src.connect(bp).connect(g).connect(c.destination);
  src.start(at); src.stop(at + 0.6);
}

/** Low traffic rumble while a round is open. */
export function trafficStart() {
  const c = unlockAudio();
  if (!c || hum) return;
  const src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise(c); src.loop = true;
  lp.type = "lowpass"; lp.frequency.value = 170;
  g.gain.setValueAtTime(0.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(0.03, c.currentTime + 0.5);
  src.connect(lp).connect(g).connect(c.destination);
  src.start();
  hum = { src, g };
}
export function trafficStop() {
  if (!hum || !ac) { hum = null; return; }
  const h = hum, now = ac.currentTime;
  hum = null;
  try { h.g.gain.cancelScheduledValues(now); h.g.gain.setTargetAtTime(0.0001, now, 0.06); h.src.stop(now + 0.35); } catch { /* already stopped */ }
}

/** Hit by a car: horn, crash noise and a low thump. */
export function hit() {
  const c = unlockAudio();
  if (!c) return;
  tone(c, 392, 392, 0, 0.22, "sawtooth", 0.05);
  tone(c, 330, 330, 0, 0.22, "sawtooth", 0.05);
  const at = c.currentTime + 0.18, src = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain();
  src.buffer = noise(c);
  lp.type = "lowpass"; lp.frequency.setValueAtTime(2600, at); lp.frequency.exponentialRampToValueAtTime(110, at + 0.6);
  g.gain.setValueAtTime(0.24, at); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.65);
  src.connect(lp).connect(g).connect(c.destination);
  src.start(at); src.stop(at + 0.7);
  tone(c, 150, 38, 0.18, 0.45, "sine", 0.3);
}

/** Cash-out / all lanes crossed: bright coin arpeggio. */
export function win() {
  const c = unlockAudio();
  if (!c) return;
  [784, 988, 1175, 1568].forEach((f, i) => tone(c, f, f, i * 0.07, 0.2, "sine", 0.09));
  tone(c, 1568, 1568, 0.3, 0.35, "triangle", 0.05);
}

export function tick() {
  const c = unlockAudio();
  if (c) tone(c, 660, 760, 0, 0.06, "triangle", 0.05);
}
