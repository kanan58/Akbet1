import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, hashSeed } from '../src/games/fair.js';

test('same seeds give identical stream; different nonce differs', () => {
  const a = createRng('s', 'c', 1), b = createRng('s', 'c', 1), c = createRng('s', 'c', 2);
  const xa = [a.next(), a.next(), a.next()], xb = [b.next(), b.next(), b.next()];
  assert.deepEqual(xa, xb);
  assert.notDeepEqual(xa, [c.next(), c.next(), c.next()]);
});

test('floats stay in [0,1) and are roughly uniform', () => {
  const r = createRng('seed', 'client', 0);
  let sum = 0; const n = 100000;
  for (let i = 0; i < n; i++) { const v = r.next(); assert.ok(v >= 0 && v < 1); sum += v; }
  assert.ok(Math.abs(sum / n - 0.5) < 0.01);
});

test('int() bounds and shuffle is a permutation', () => {
  const r = createRng('x', 'y', 5);
  for (let i = 0; i < 1000; i++) { const v = r.int(7); assert.ok(v >= 0 && v < 7); }
  const out = r.shuffle(Array.from({ length: 25 }, (_, i) => i));
  assert.deepEqual([...out].sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i));
  assert.throws(() => r.int(0));
});

test('hashSeed is stable sha256', () => {
  assert.equal(hashSeed('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
