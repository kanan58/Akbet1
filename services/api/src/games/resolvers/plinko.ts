import type { Rng } from '../fair.js';

export type PlinkoRisk = 'low' | 'med' | 'high';
export type PlinkoRows = 8 | 12 | 16;

/** Bin multipliers in hundredths, generated offline; table RTP is 97.8-98.0% (asserted in tests). */
export const PLINKO_TABLES: Record<string, number[]> = {
  '8_low': [493, 285, 146, 70, 50, 70, 146, 285, 493],
  '8_med': [1030, 451, 154, 45, 30, 45, 154, 451, 1030],
  '8_high': [2227, 624, 117, 24, 20, 24, 117, 624, 2227],
  '12_low': [739, 511, 332, 199, 111, 63, 50, 63, 111, 199, 332, 511, 739],
  '12_med': [1845, 1080, 568, 256, 97, 38, 30, 38, 97, 256, 568, 1080, 1845],
  '12_high': [5302, 2345, 871, 253, 57, 21, 20, 21, 57, 253, 871, 2345, 5302],
  '16_low': [1000, 758, 554, 387, 256, 159, 94, 59, 50, 59, 94, 159, 256, 387, 554, 758, 1000],
  '16_med': [2817, 1897, 1205, 710, 378, 176, 73, 35, 30, 35, 73, 176, 378, 710, 1205, 1897, 2817],
  '16_high': [9908, 5441, 2729, 1212, 456, 139, 39, 20, 20, 20, 39, 139, 456, 1212, 2729, 5441, 9908],
};

export function plinkoInit(rng: Rng, rows: PlinkoRows, risk: PlinkoRisk) {
  const table = PLINKO_TABLES[`${rows}_${risk}`];
  if (!table) throw new RangeError('bad rows/risk');
  const path: number[] = [];
  let bin = 0;
  for (let i = 0; i < rows; i++) { const right = rng.next() < 0.5 ? 0 : 1; path.push(right); bin += right; }
  return { state: { rows, risk, path, bin, mult100: table[bin]! } };
}
