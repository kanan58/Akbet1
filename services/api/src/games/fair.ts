import { createHash, createHmac, randomBytes } from 'node:crypto';

export const newServerSeed = (): string => randomBytes(32).toString('hex');
export const hashSeed = (seed: string): string => createHash('sha256').update(seed).digest('hex');

export interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [0, max). */
  int(max: number): number;
  /** In-place Fisher-Yates shuffle. */
  shuffle<T>(arr: T[]): T[];
}

/** Deterministic stream: HMAC-SHA256(serverSeed, `clientSeed:nonce:block`), 4 bytes per float. */
export function createRng(serverSeed: string, clientSeed: string, nonce: number): Rng {
  let block = 0;
  let buf: Buffer = Buffer.alloc(0);
  let pos = 0;
  const refill = (): void => {
    buf = createHmac('sha256', serverSeed).update(`${clientSeed}:${nonce}:${block++}`).digest();
    pos = 0;
  };
  const next = (): number => {
    if (pos + 4 > buf.length) refill();
    let f = 0;
    for (let i = 0; i < 4; i++) f += buf[pos + i]! / 256 ** (i + 1);
    pos += 4;
    return f;
  };
  const int = (max: number): number => {
    if (!Number.isInteger(max) || max <= 0) throw new RangeError('max must be a positive integer');
    return Math.floor(next() * max);
  };
  const shuffle = <T>(arr: T[]): T[] => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = int(i + 1);
      [arr[i], arr[j]] = [arr[j]!, arr[i]!];
    }
    return arr;
  };
  return { next, int, shuffle };
}
