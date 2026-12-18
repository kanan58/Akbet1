// Checks that each game really pays back the configured RTP.
// Run: npm run sim            (1,000,000 rounds per game)
import * as E from "../src/games/engine.ts";

const N = 1_000_000;
const RTP = Number(process.env.RTP ?? 85);

function run(name: string, round: () => number) {
  let returned = 0;
  for (let i = 0; i < N; i++) returned += round(); // bet = 1
  console.log(name.padEnd(28), (returned / N * 100).toFixed(2) + "% returned");
}

console.log(`Configured RTP: ${RTP}%  rounds per game: ${N}\n`);
run("dice under 50", () => E.dice(RTP, 5000, false).multiplier);
run("dice over 90 (10% chance)", () => E.dice(RTP, 9000, true).multiplier);
run("dice under 2 (2% chance)", () => E.dice(RTP, 200, false).multiplier);
run("coinflip", () => E.coinflip(RTP, "heads").multiplier);
run("wheel", () => E.wheel(RTP).multiplier);
run("plinko", () => E.plinko(RTP).multiplier);
run("multi-hot-5", () => E.multiHot5(RTP).multiplier);
run("foxy-hot-20", () => E.foxyHot20(RTP).multiplier);
for (const x of [1.5, 2, 5, 20]) {
  run(`crash cashout at ${x}x`, () => {
    const cp = E.crashPoint(RTP);
    return cp > 1 && cp >= x ? x : 0;
  });
}
for (const [m, k] of [[3, 3], [5, 3], [10, 2]]) {
  run(`mines ${m} mines, ${k} picks`, () => {
    const mines = new Set(E.placeMines(m));
    for (let t = 0; t < k; t++) if (mines.has(t)) return 0;
    return E.minesMultiplier(RTP, m, k);
  });
}
