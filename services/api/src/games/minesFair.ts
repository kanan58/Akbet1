// Provably-fair Mines layout. The mine positions are a pure function of (serverSeed, roundId, mineCount).
// The server publishes sha256(serverSeed) when the round starts, before any tile is picked, and reveals the seed
// when the round ends, so anyone can recompute the layout and check it was fixed before the first pick.
import { createRng } from "./fair.js";

export const MINES_TILES = 25;

export const MINES_FAIR_ALGORITHM = [
  "seedHash = sha256(serverSeed), published at round start.",
  "stream: for block = 0, 1, 2 ... digest = HMAC_SHA256(key = serverSeed, message = `${roundId}:0:${block}`).",
  "each random float = sum over 4 bytes b[i] of b[i] / 256^(i+1); bytes are consumed in order, 4 per float.",
  "tiles = [0..24]; for i = 24 down to 1: j = floor(float * (i + 1)); swap tiles[i] and tiles[j].",
  "mines = the first mineCount entries of the shuffled tiles.",
].join(" ");

export function deriveMines(serverSeed: string, roundId: string, mineCount: number): number[] {
  if (!Number.isInteger(mineCount) || mineCount < 1 || mineCount > MINES_TILES - 1) {
    throw new RangeError("mines must be 1-24");
  }
  const rng = createRng(serverSeed, roundId, 0);
  const tiles = rng.shuffle(Array.from({ length: MINES_TILES }, (_, i) => i));
  return tiles.slice(0, mineCount);
}

export const sameLayout = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
