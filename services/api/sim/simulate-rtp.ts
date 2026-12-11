import { createRng } from '../src/games/fair.js';
import { payoutFor } from '../src/games/resolvers/money.js';
import { crashPoint } from '../src/games/resolvers/crash.js';
import { minesInit, minesReveal, minesCashout } from '../src/games/resolvers/mines.js';
import { plinkoInit, type PlinkoRisk, type PlinkoRows } from '../src/games/resolvers/plinko.js';
import { baccaratInit, type BaccaratBet } from '../src/games/resolvers/baccarat.js';

const N = Number(process.argv[2] ?? 200000), STAKE = 1000;
const run = (name: string, f: (i: number) => number): void => {
  let paid = 0;
  for (let i = 0; i < N; i++) paid += f(i);
  console.log(`${name.padEnd(28)} RTP ${((paid / (N * STAKE)) * 100).toFixed(2)}%`);
};
const R = (i: number) => createRng('sim-server-seed', 'sim-client', i);

run('crash cashout @2.00x', (i) => (crashPoint(R(i)) >= 200 ? payoutFor(STAKE, 200) : 0));
run('crash cashout @1.50x', (i) => (crashPoint(R(i)) >= 150 ? payoutFor(STAKE, 150) : 0));
run('mines 3 mines, 3 safe, cash', (i) => {
  let { state } = minesInit(R(i), 3);
  const order = R(i + 9e6).shuffle(Array.from({ length: 25 }, (_, k) => k));
  for (let t = 0, got = 0; got < 3; t++) {
    const r = minesReveal(state, order[t]!);
    if (r.kind === 'boom') return 0;
    state = r.state; got++;
  }
  return payoutFor(STAKE, minesCashout(state));
});
for (const [rows, risk] of [[8, 'low'], [12, 'med'], [16, 'high']] as [PlinkoRows, PlinkoRisk][])
  run(`plinko ${rows} ${risk}`, (i) => payoutFor(STAKE, plinkoInit(R(i), rows, risk).state.mult100));
for (const bet of ['player', 'banker', 'tie'] as BaccaratBet[])
  run(`baccarat ${bet}`, (i) => baccaratInit(R(i), bet, STAKE).payout);
