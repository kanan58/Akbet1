import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng } from '../src/games/fair.js';
import { payoutFor } from '../src/games/resolvers/money.js';
import { crashPoint, multiplierAt, crashCashout } from '../src/games/resolvers/crash.js';
import { minesInit, minesMultiplier, minesReveal, minesCashout } from '../src/games/resolvers/mines.js';
import { PLINKO_TABLES, plinkoInit } from '../src/games/resolvers/plinko.js';
import { baccaratInit, dealBaccarat } from '../src/games/resolvers/baccarat.js';
import { evaluate, vpDeal, vpDraw, VP_PAYS } from '../src/games/resolvers/videopoker.js';

const H = (s: string) => s.split(' ').map((x) => ({ rank: +x.split('-')[0]!, suit: +x.split('-')[1]! }));

test('payout floors in house favour', () => { assert.equal(payoutFor(333, 195), 649); assert.equal(payoutFor(100, 100), 100); });

test('crash: point >= 1.00, growth monotonic, bust pays 0', () => {
  for (let i = 0; i < 2000; i++) assert.ok(crashPoint(createRng('s', 'c', i)) >= 100);
  assert.equal(multiplierAt(0), 100); assert.ok(multiplierAt(5000) > multiplierAt(1000));
  assert.equal(crashCashout({ crashPoint: 150, startedAt: 0 }, 1000), multiplierAt(1000));
  assert.equal(crashCashout({ crashPoint: 150, startedAt: 0 }, 60000), 0);
});

test('mines: shape, multipliers, boom/cash flow', () => {
  const { state } = minesInit(createRng('s', 'c', 1), 3);
  assert.equal(new Set(state.mines).size, 3);
  assert.equal(minesMultiplier(1, 1), Math.floor((25 / 24) * 99));
  assert.ok(minesMultiplier(3, 2) > minesMultiplier(3, 1));
  assert.throws(() => minesCashout(state));
  const safe = Array.from({ length: 25 }, (_, i) => i).find((i) => !state.mines.includes(i))!;
  const r = minesReveal(state, safe);
  assert.equal(r.kind, 'safe'); assert.throws(() => minesReveal(r.state, safe));
  assert.equal(minesReveal(state, state.mines[0]!).kind, 'boom');
  assert.throws(() => minesInit(createRng('a', 'b', 0), 25));
});

test('plinko: every table is 97.5%-98.1% RTP, bins match path', () => {
  for (const [k, row] of Object.entries(PLINKO_TABLES)) {
    const n = +k.split('_')[0]!; let rtp = 0, c = 1;
    for (let b = 0; b <= n; b++) { if (b) c = (c * (n - b + 1)) / b; rtp += (c / 2 ** n) * row[b]! / 100; }
    assert.ok(rtp > 0.975 && rtp < 0.981, `${k} ${rtp}`);
  }
  const { state } = plinkoInit(createRng('s', 'c', 9), 12, 'med');
  assert.equal(state.path.reduce((a, b) => a + b, 0), state.bin);
});

test('baccarat: hands obey rules over many rounds; payouts consistent', () => {
  for (let i = 0; i < 20000; i++) {
    const h = dealBaccarat(createRng('s', 'c', i));
    const p2 = h.player.slice(0, 2).reduce((a, c) => a + (c.rank >= 10 ? 0 : c.rank), 0) % 10;
    const b2 = h.banker.slice(0, 2).reduce((a, c) => a + (c.rank >= 10 ? 0 : c.rank), 0) % 10;
    if (p2 >= 8 || b2 >= 8) assert.ok(h.player.length === 2 && h.banker.length === 2);
    assert.ok(h.player.length <= 3 && h.banker.length <= 3);
    if (h.player.length === 2 && p2 <= 5 && p2 < 8 && b2 < 8) assert.fail('player must draw on 0-5');
  }
  const r = baccaratInit(createRng('s', 'c', 3), 'banker', 1000);
  assert.ok([0, 1000, 1950].includes(r.payout));
});

test('video poker: evaluator', () => {
  assert.equal(evaluate(H('10-0 11-0 12-0 13-0 14-0')), 'royal');
  assert.equal(evaluate(H('2-1 3-1 4-1 5-1 14-1')), 'straightFlush');
  assert.equal(evaluate(H('9-0 9-1 9-2 9-3 4-0')), 'fourKind');
  assert.equal(evaluate(H('9-0 9-1 9-2 4-3 4-0')), 'fullHouse');
  assert.equal(evaluate(H('2-0 6-0 9-0 11-0 13-0')), 'flush');
  assert.equal(evaluate(H('2-0 3-1 4-2 5-3 6-0')), 'straight');
  assert.equal(evaluate(H('10-0 11-1 12-2 13-3 14-0')), 'straight');
  assert.equal(evaluate(H('9-0 9-1 9-2 4-3 5-0')), 'threeKind');
  assert.equal(evaluate(H('9-0 9-1 4-2 4-3 5-0')), 'twoPair');
  assert.equal(evaluate(H('11-0 11-1 4-2 7-3 5-0')), 'jacksOrBetter');
  assert.equal(evaluate(H('10-0 10-1 4-2 7-3 5-0')), 'none');
});

test('video poker: draw keeps holds, replaces from fixed deck, pays table', () => {
  const { state } = vpDeal(createRng('s', 'c', 4));
  const out = vpDraw(state, [true, true, true, true, true], 1000);
  assert.deepEqual(out.state.hand, state.hand);
  assert.equal(out.payout, payoutFor(1000, VP_PAYS[out.state.result]!));
  const redraw = vpDraw(state, [false, false, false, false, false], 1000);
  assert.deepEqual(redraw.state.hand.map((c) => c.rank + ':' + c.suit).length, 5);
  assert.throws(() => vpDraw(state, [true], 1000));
});
