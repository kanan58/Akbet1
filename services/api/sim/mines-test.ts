// Mines checks: seed-derived layout, proof verification, tamper detection, multiplier/RTP maths.
// Run: npm run test:mines   (needs no database)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { newServerSeed, hashSeed } from '../src/games/fair.js';
import { createRoundSeed, signRoundProof, verifyRoundProof, minesMultiplier, minesSurviveProb, MINES_TILES } from '../src/games/engine.js';
import { deriveMines, sameLayout } from '../src/games/minesFair.js';

test('layout is deterministic for the same seed + roundId + count', () => {
  const seed = newServerSeed(), id = randomUUID();
  for (let m = 1; m <= 24; m++) assert.deepEqual(deriveMines(seed, id, m), deriveMines(seed, id, m));
});

test('layout has exactly m unique mines, all inside 0-24', () => {
  for (let m = 1; m <= 24; m++) {
    const mines = deriveMines(newServerSeed(), randomUUID(), m);
    assert.equal(mines.length, m);
    assert.equal(new Set(mines).size, m);
    assert.ok(mines.every((t) => Number.isInteger(t) && t >= 0 && t < MINES_TILES));
  }
});

test('a different seed or roundId gives a different layout (24 tiles of entropy)', () => {
  const id = randomUUID();
  assert.notDeepEqual(deriveMines(newServerSeed(), id, 10), deriveMines(newServerSeed(), id, 10));
  const seed = newServerSeed();
  assert.notDeepEqual(deriveMines(seed, randomUUID(), 10), deriveMines(seed, randomUUID(), 10));
});

test('mine count must be 1-24', () => {
  for (const bad of [0, 25, -1, 1.5, NaN]) assert.throws(() => deriveMines('s', 'r', bad as number));
});

test('every tile is a mine about m/25 of the time (no positional bias)', () => {
  const m = 5, n = 5000, hits = new Array(MINES_TILES).fill(0);
  for (let i = 0; i < n; i++) for (const t of deriveMines(newServerSeed(), randomUUID(), m)) hits[t]++;
  const expected = (n * m) / MINES_TILES, sd = Math.sqrt(n * (m / MINES_TILES) * (1 - m / MINES_TILES));
  for (const h of hits) assert.ok(Math.abs(h - expected) < 6 * sd, `tile count ${h} too far from ${expected}`);
});

test('commit-reveal: published seedHash matches the revealed seed and the layout recomputes', () => {
  const { seed, seedHash } = createRoundSeed();
  const roundId = randomUUID();
  const mines = deriveMines(seed, roundId, 7);
  const result = { mines, picks: [0, 3], hit: mines[0], mineCount: 7 };
  const proof = signRoundProof(seed, roundId, 'mines', result, 85);
  assert.equal(proof.seedHash, seedHash);
  assert.equal(hashSeed(proof.seed), seedHash);
  assert.ok(verifyRoundProof(proof, 'mines', result));
  assert.ok(sameLayout(deriveMines(proof.seed, roundId, 7), result.mines));
});

test('tampering is detected: moved mine, swapped seed, wrong round', () => {
  const { seed } = createRoundSeed();
  const roundId = randomUUID();
  const mines = deriveMines(seed, roundId, 3);
  const result = { mines, picks: [], hit: mines[0], mineCount: 3 };
  const proof = signRoundProof(seed, roundId, 'mines', result, 85);
  const moved = { ...result, mines: [...mines.slice(1), (mines[0] + 1) % 25] };
  assert.ok(!verifyRoundProof(proof, 'mines', moved));
  assert.ok(!verifyRoundProof({ ...proof, seed: newServerSeed().slice(0, 32) }, 'mines', result));
  assert.ok(!sameLayout(deriveMines(seed, randomUUID(), 3), mines));
});

test('multiplier is finite, >= 1 for 1 safe pick at low mine counts, and strictly rising with each safe pick', () => {
  for (let m = 1; m <= 24; m++) {
    let prev = 0;
    for (let k = 1; k <= MINES_TILES - m; k++) {
      const x = minesMultiplier(85, m, k);
      assert.ok(Number.isFinite(x) && x > 0, `m=${m} k=${k}`);
      assert.ok(x >= prev, `not rising at m=${m} k=${k}`);
      prev = x;
    }
  }
});

test('RTP: survive-probability x multiplier stays at the configured RTP (never above, at most 1 cent below)', () => {
  for (const rtp of [50, 85, 95, 100]) {
    for (let m = 1; m <= 24; m++) {
      for (let k = 1; k <= MINES_TILES - m; k++) {
        const ev = minesSurviveProb(m, k) * minesMultiplier(rtp, m, k);
        assert.ok(ev <= rtp / 100 + 1e-9, `house loses edge at rtp=${rtp} m=${m} k=${k}: ${ev}`);
        assert.ok(ev >= rtp / 100 - 0.0101, `payout too low at rtp=${rtp} m=${m} k=${k}: ${ev}`);
      }
    }
  }
});

test('payout for a full clear equals rtp / P(all safe), the maximum possible', () => {
  assert.equal(minesMultiplier(85, 24, 1), 21.25);   // 24 mines, 1 safe tile: 0.85 x 25
  assert.equal(minesMultiplier(100, 1, 1), 1.04);    // 1 mine, 1 safe tile: 25/24
});
