// Foil-scratching noise for the Scratch ticket: a short filtered noise burst, pitched by how fast the finger moves.
// Own audio context (synthesised, nothing to download). The caller checks the shared mute switch first.
let ctx: AudioContext | null = null;
let buf: AudioBuffer | null = null;
let lastAt = 0;

function ac(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const C = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx && ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** speed = pixels the finger moved since the last call. At most one burst every 60 ms. */
export function scratchNoise(speed: number): void {
  const c = ac();
  if (!c) return;
  const now = c.currentTime;
  if (now - lastAt < 0.06) return;
  lastAt = now;
  if (!buf) {
    const len = Math.floor(c.sampleRate * 0.09);
    buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / len);
  }
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1500 + Math.min(speed, 40) * 60;
  bp.Q.value = 0.9;
  const g = c.createGain();
  g.gain.value = Math.min(0.16, 0.05 + speed * 0.003);
  src.connect(bp);
  bp.connect(g);
  g.connect(c.destination);
  src.start(now);
}
