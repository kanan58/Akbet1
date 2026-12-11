import type { Rng } from '../fair.js';

export const MINES_SIZE = 25;
const EDGE_PERCENT = 1;

export interface MinesState { mines: number[]; revealed: number[]; count: number }

export function minesInit(rng: Rng, count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 24) throw new RangeError('mines must be 1-24');
  const tiles = rng.shuffle(Array.from({ length: MINES_SIZE }, (_, i) => i));
  return { state: { mines: tiles.slice(0, count), revealed: [], count } as MinesState };
}

/** Fair odds for k safe reveals, minus 1% edge, in hundredths. */
export function minesMultiplier(count: number, safeRevealed: number): number {
  let odds = 1;
  for (let i = 0; i < safeRevealed; i++) odds *= (MINES_SIZE - i) / (MINES_SIZE - count - i);
  return Math.floor(odds * (100 - EDGE_PERCENT));
}

export type MinesResult =
  | { kind: 'safe'; state: MinesState; mult100: number }
  | { kind: 'boom'; state: MinesState }
  | { kind: 'cleared'; state: MinesState; mult100: number };

export function minesReveal(s: MinesState, tile: number): MinesResult {
  if (!Number.isInteger(tile) || tile < 0 || tile >= MINES_SIZE) throw new RangeError('bad tile');
  if (s.revealed.includes(tile)) throw new Error('tile already revealed');
  if (s.mines.includes(tile)) return { kind: 'boom', state: { ...s, revealed: [...s.revealed, tile] } };
  const state = { ...s, revealed: [...s.revealed, tile] };
  const mult100 = minesMultiplier(s.count, state.revealed.length);
  return state.revealed.length === MINES_SIZE - s.count ? { kind: 'cleared', state, mult100 } : { kind: 'safe', state, mult100 };
}

export function minesCashout(s: MinesState): number {
  if (s.revealed.length === 0) throw new Error('reveal at least one tile first');
  return minesMultiplier(s.count, s.revealed.length);
}

export const minesPublic = (s: MinesState) => ({ revealed: s.revealed, count: s.count });
