// Deterministic (no database) tests for House-Banked Poker.   npm run test:poker-house
// Hand rankings, Pai Gow split validation, house way, settlement, RTP / house-edge math, seed -> deck verification.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as P from "../src/games/poker.ts";
import { signRoundProof } from "../src/games/engine.ts";
import { canonical } from "../src/games/arcade.ts";

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
  if (!cond) fails++;
};
const seedOf = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

// "As Kd Th 2c", "Jk" = joker
const card = (s: string) => (s === "Jk" ? P.JOKER : "shdc".indexOf(s[1]!) * 13 + "23456789TJQKA".indexOf(s[0]!));
const h = (s: string) => s.split(" ").map(card);
const v3 = (s: string) => P.hand3(h(s));
const v5 = (s: string) => P.value5(h(s));
const v2 = (s: string) => P.value2(h(s));
const strictlyDescending = (v: number[]) => v.every((x, i) => i === 0 || v[i - 1]! > x);

// ---------------- Three Card Poker rankings ----------------
{
  const counts: Record<string, number> = {};
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++) {
    const n = P.tcName(P.value3(a, b, c));
    counts[n] = (counts[n] ?? 0) + 1;
  }
  const want = { straight_flush: 48, three_of_a_kind: 52, straight: 720, flush: 1096, pair: 3744, high_card: 16440 };
  ok("3CP category counts over all 22100 hands", Object.entries(want).every(([k, n]) => counts[k] === n), JSON.stringify(counts));
  ok("3CP order: SF > trips > straight > flush > pair > high",
    strictlyDescending(["4s 3s 2s", "As Ah Ad", "As Kh Qd", "As Ks Js", "As Ah Kd", "As Kh Jd"].map(v3)));
  ok("3CP A-2-3 is the lowest straight, Q-K-A the highest", v3("As 2h 3d") < v3("2s 3h 4d") && v3("Qs Kh Ad") > v3("Js Qh Kd"));
  ok("3CP kickers decide pairs and high cards, suits never do", v3("Ks Kh 3d") > v3("Kd Kc 2s") && v3("As 9h 7d") === v3("Ah 9d 7c"));
  ok("3CP dealer qualifies with queen high or better",
    P.dealerQualifies(v3("Qs 3h 2d")) && P.dealerQualifies(v3("2s 2h 3d")) && !P.dealerQualifies(v3("Js Th 8d")));
}

// ---------------- Pai Gow rankings ----------------
{
  const counts: Record<string, number> = {};
  for (let a = 0; a < 53; a++) for (let b = a + 1; b < 53; b++) for (let c = b + 1; c < 53; c++)
    for (let d = c + 1; d < 53; d++) for (let e = d + 1; e < 53; e++) {
      const n = P.pgName(P.value5([a, b, c, d, e]));
      counts[n] = (counts[n] ?? 0) + 1;
    }
  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  ok("Pai Gow: every one of the 2,869,685 five-card hands is ranked", total === 2_869_685);
  ok("Pai Gow combinatorics: five aces 1, royal 24, quads 828, full house 4368",
    counts.five_aces === 1 && counts.royal_flush === 24 && counts.four_of_a_kind === 828 && counts.full_house === 4368, JSON.stringify(counts));
  ok("Pai Gow order: five aces > royal > SF > quads > full > flush > straight > trips > two pair > pair > high", strictlyDescending(
    ["As Ah Ad Ac Jk", "As Ks Qs Js Ts", "9s 8s 7s 6s 5s", "Ks Kh Kd Kc 2s", "Qs Qh Qd 2c 2s", "As Ks 9s 5s 3s",
      "9s 8h 7d 6c 5s", "7s 7h 7d Ac Ks", "As Ah Kd Kc 2s", "As Ah Kd Qc Js", "As Kh Qd Jc 9s"].map(v5)));
  ok("Pai Gow A-2-3-4-5 is the second-highest straight",
    v5("As 2h 3d 4c 5s") > v5("Ks Qh Jd Tc 9s") && v5("As 2h 3d 4c 5s") < v5("As Kh Qd Jc Ts"));
}
{
  ok("joker completes a straight", P.pgName(v5("9s 8h 7d 6c Jk")) === "straight" && v5("9s 8h 7d 6c Jk") === v5("Ts 9h 8d 7c 6s"));
  ok("joker completes a flush as the highest missing card", v5("As 9s 5s 3s Jk") === v5("As Ks 9s 5s 3s"));
  ok("joker completes a straight flush", P.pgName(v5("9s 8s 7s 6s Jk")) === "straight_flush");
  ok("otherwise the joker is an ace, never another card",
    v5("Ks Kh 7d 4c Jk") === v5("Ks Kh As 7d 4c") && P.pgName(v5("As 9h 7d 4c Jk")) === "pair" && v2("Ah Jk") === v2("Ah Ad"));
}

// ---------------- High must beat Low ----------------
const legal = (high: string, low: string) => P.isLegalSplit({ high: h(high), low: h(low) });
ok("foul: pair in front of a high-card back hand", !legal("As Kh 9d 7c 5s", "2s 2h"));
ok("foul: higher pair in front than behind", !legal("3s 3h Ad Kc Qs", "4s 4h"));
ok("foul: better high card in front than behind", !legal("Ks 9h 7d 5c 3s", "Ah 2d") && !legal("As Qh 9d 7c 5s", "Ad Kd"));
ok("legal: higher pair behind", legal("4s 4h Ad Kc Qs", "3s 3h"));
ok("legal: two high cards, back hand ahead on the second card", legal("As Kh 9d 7c 5s", "Ad Qd"));
ok("legal: equal pair, the back hand has kickers", legal("7s 7h 4d 3c 2s", "7d 7c"));
ok("legal: any pair behind beats a high-card front", legal("2s 2h 3d 4c 6s", "Ah Kd"));
{
  const cards = h("As Ah 9d 7c 5s 3h 2d");
  let threw = 0;
  for (const bad of [[0, 0], [0, 7], [-1, 2], [1.5, 2], [0]]) { try { P.splitByLow(cards, bad); } catch { threw++; } }
  ok("set: positions must be two different cards 0..6", threw === 5);
}

// ---------------- house way ----------------
const way = (cards: string, low: string) => {
  const got = P.houseWay(h(cards)).low.map(P.rankOf).sort((a, b) => b - a).join();
  const want = h(low).map(P.rankOf).sort((a, b) => b - a).join();
  ok(`house way ${cards} -> ${low}`, got === want, "got " + got);
};
way("As Kh 9d 7c 5s 3h 2d", "Kh 9d");          // no pair
way("8s 8h Ad Kc 5s 3h 2d", "Ad Kc");          // one pair
way("As Ah 9d 9c 5s 3h 2d", "9d 9c");          // two pair with aces: split
way("8s 8h 4d 4c As 3h 2d", "As 3h");          // small two pair with an ace: keep both behind
way("Ks Kh Qd Qc 5s 3h 2d", "Qd Qc");          // big two pair: split
way("Ks Kh 8d 8c 3s 3h 2d", "Ks Kh");          // three pairs
way("7s 7h 7d Kc 9s 3h 2d", "Kc 9s");          // trips
way("As Ah Ad Kc 9s 3h 2d", "As Kc");          // trip aces
way("7s 7h 7d 9c 9s 3h 2d", "9c 9s");          // full house
way("9s 9h 9d 4c 4s 4h 2d", "9s 9h");          // two trips
way("5s 5h 5d 5c As 3h 2d", "As 3h");          // small quads stay together
way("Qs Qh Qd Qc As 3h 2d", "Qs Qh");          // big quads split
way("As Ah Ad Ac Jk Ks Kh", "Ks Kh");          // five aces with kings
way("As Ah Ad Ac Jk 7s 2h", "As Ah");          // five aces
way("9s 8h 7d 6c 5s Ah Kd", "Ah Kd");          // straight stays behind
way("As Ks 9s 5s 3s Qh 7d", "Qh 7d");          // flush stays behind
way("2s 2h 3d 4c 5s 6h Kd", "Kd 2s");          // straight with a pair: best front
{
  let fouls = 0;
  for (let i = 0; i < 100_000; i++) {
    const d = P.deal("pai_gow_poker", seedOf("legal:" + i), "r");
    for (const cards of [d.player, d.dealer]) {
      const s = P.houseWay(cards);
      if (!P.isLegalSplit(s) || new Set([...s.high, ...s.low]).size !== 7) fouls++;
    }
  }
  ok("house way is a legal split on 200,000 seeded hands", fouls === 0, `fouls ${fouls}`);
}

// ---------------- settlement ----------------
{
  const s = (p: string, d: string, dec: "play" | "fold" = "play", k = 1) => P.tcSettle(h(p), h(d), dec, k);
  ok("3CP dealer not qualified: ante pays 1:1, play pushes", s("Ks 9h 4d", "Js 8h 2c").units === 3);
  ok("3CP win pays both 1:1; tie pushes; loss and fold pay 0",
    s("As 9h 4d", "Qs 8h 2c").units === 4 && s("Qh 8d 2s", "Qs 8h 2c").units === 2 && s("Qs 3h 2c", "Ks 8h 2d").units === 0 && s("As Ah Ad", "Ks 8h 2d", "fold").units === 0);
  ok("3CP ante bonus 5 / 4 / 1, paid even when the dealer wins",
    s("4s 3s 2s", "Qs Ks As").units === 5 && s("As Ah Ad", "Js 8h 2c").units === 7 && s("5s 6h 7d", "8s 9h Tc").units === 1);
  const split = (cards: string, low: number[]) => P.splitByLow(h(cards), low);
  const dealer = split("Ks Kh 9d 7c 5s Qh Jd", [5, 6]);
  const run = (cards: string, low: number[]) => P.pgSettle(split(cards, low), dealer, 0.95);
  ok("Pai Gow win both = 1.95, lose both = 0, split = push",
    run("As Ah 9s 7s 5d Ac Kd", [5, 6]).units === 1.95 && run("2s 2h 3d 4c 6s 7h 8d", [5, 6]).units === 0 && run("As Ah 9s 7s 5d 3c 2d", [5, 6]).units === 1);
  ok("Pai Gow dealer wins copies", P.pgSettle(dealer, dealer, 0.95).result === "lose");
  ok("Pai Gow fold pays 0", P.pgSettle(null, dealer, 0.95).units === 0);
}

// ---------------- RTP / house edge ----------------
{
  const std = P.tcOptimal(1);
  ok("3CP exact: house edge 3.373% of the ante", Math.abs(-std.evPerAnte - 0.03373) < 5e-6, (-std.evPerAnte * 100).toFixed(4) + "%");
  ok("3CP exact: optimal play rate 67.42% (Q-6-4 or better) and RTP 97.99%",
    Math.abs(std.playRate - 14900 / 22100) < 1e-12 && (std.rtp * 100).toFixed(2) === "97.99");
  // simulate full rounds through resolveHand with the Q-6-4 rule
  const q64 = v3("Qs 6h 4d");
  let net = 0;
  const N = 300_000;
  for (let i = 0; i < N; i++) {
    const seed = seedOf("tc:" + i);
    const play = P.hand3(P.deal("three_card_poker", seed, "r").player) >= q64;
    const r = P.resolveHand("three_card_poker", seed, "r", 1, 1, play ? "play" : "fold");
    net += r.units - r.staked;
  }
  ok("3CP simulation of 300,000 rounds agrees with the exact edge", Math.abs(net / N + 0.03373) < 0.008, (net / N * 100).toFixed(2) + "%");
}
{
  let w = 0, l = 0;
  const N = 200_000;
  for (let i = 0; i < N; i++) {
    const r = P.resolveHand("pai_gow_poker", seedOf("pg:" + i), "r", 0.95, 1, "house_way");
    if (r.outcome.result === "win") w++;
    else if (r.outcome.result === "lose") l++;
  }
  ok("Pai Gow simulation of 200,000 hands agrees with the calibrated win / loss rates",
    Math.abs(w / N - P.PG_P_WIN) < 0.004 && Math.abs(l / N - P.PG_P_LOSE) < 0.004, `win ${(w / N).toFixed(4)} lose ${(l / N).toFixed(4)}`);
}
for (const game of P.POKER_GAMES) {
  let close = true, mono = true, prev = -1, worst = "";
  for (const rtp of [50, 70, 85, 92, 95, 96.67, 97.99, 99, 100]) {
    const k = P.profitFactor(game, rtp);
    const got = P.rtpForFactor(game, k);
    // Three Card Poker: RTP steps slightly where the optimal strategy starts playing another hand.
    // Neither game can go below P.minRtp: at k = 0 a win only returns the stake (Three Card Poker 50.44%, Pai Gow Poker 69.77%).
    const floor = k === 0 && rtp < P.minRtp(game);
    if (!floor && Math.abs(got - rtp) > 0.02) { close = false; worst = `${rtp} -> k ${k} -> ${got.toFixed(4)}`; }
    if (k <= prev) mono = false;
    prev = k;
  }
  ok(`${game}: configured RTP 50..100 maps to payouts that return it (within 0.02)`, close, worst);
  ok(`${game}: higher RTP always pays more`, mono);
  const std = Number(P.rtpForFactor(game, P.STANDARD_K[game]).toFixed(2));
  ok(`${game}: the default RTP ${std} gives the standard table`, P.profitFactor(game, std) === P.STANDARD_K[game]);
}
{
  ok("3CP below the 50.44% floor clamps to zero winnings", P.profitFactor("three_card_poker", 50) === 0 && P.rtpForFactor("three_card_poker", 0).toFixed(2) === "50.44");
  ok("Pai Gow standard table returns 97.33%", P.rtpForFactor("pai_gow_poker", 0.95).toFixed(2) === "97.33");
  const sql = readFileSync(new URL("../../../db/migrations/024_poker_house.sql", import.meta.url), "utf8");
  ok("migration 024 registers both games at their standard-table RTP", P.POKER_GAMES.every((g) =>
    new RegExp(`'${g}',\\s+${P.rtpForFactor(g, P.STANDARD_K[g]).toFixed(2)},`).test(sql)));
}
{
  let threw = 0;
  for (const rtp of [49.99, 100.01, NaN]) { try { P.profitFactor("three_card_poker", rtp); } catch { threw++; } }
  ok("RTP outside 50..100 is refused", threw === 3);
}

// ---------------- seed -> deck -> verification ----------------
for (const game of P.POKER_GAMES) {
  const seed = seedOf("verify:" + game), id = "11111111-1111-1111-1111-111111111111";
  const deck = P.shuffledDeck(game, seed, id);
  ok(`${game}: a seed always gives the same full deck with no repeated card`,
    deck.join() === P.shuffledDeck(game, seed, id).join() && new Set(deck).size === P.deckSize(game) && deck.join() !== P.shuffledDeck(game, seed, "other").join());
  const decisions = game === "three_card_poker" ? (["play", "fold"] as const) : (["house_way", "set", "fold"] as const);
  for (const decision of decisions) {
    const low = decision === "set" ? P.houseWay(P.deal(game, seed, id).player).low.map((c) => P.deal(game, seed, id).player.indexOf(c)) : undefined;
    const r = P.resolveHand(game, seed, id, P.STANDARD_K[game], 10, decision, low);
    const outcome = canonical(r.outcome);
    const row = {
      id, game_id: game, status: "lost", result: JSON.parse(JSON.stringify(outcome)), bet: r.staked.toFixed(2),
      payout: P.payoutOf(10, r.units).toFixed(2), round_proof: signRoundProof(seed, id, game, outcome, 97),
    };
    const good = P.verifyPokerRound(row);
    const badCards = P.verifyPokerRound({ ...row, result: { ...row.result, dealer: [...row.result.dealer].reverse() } });
    const badPay = P.verifyPokerRound({ ...row, payout: (Number(row.payout) + 1).toFixed(2) });
    ok(`${game} ${decision}: verifies, and tampered cards or payout do not`, good.verified && !badCards.verified && !badPay.verified);
  }
}

// ---------------- lowest reachable RTP ----------------
{
  for (const game of P.POKER_GAMES) {
    let negative = 0, missed = 0;
    for (let r = 50; r <= 100; r += 0.5) {
      const k = P.profitFactor(game, r);
      if (k < 0) negative++;
      if (r >= P.minRtp(game) && Math.abs(P.rtpForFactor(game, k) - r) > 0.05) missed++;
    }
    ok(`${game}: the profit factor is never negative for any RTP from 50 to 100`, negative === 0);
    ok(`${game}: from minRtp (${P.minRtp(game)}) up, the configured RTP is reached (within 0.05)`, missed === 0);
  }
  ok("pai_gow_poker: RTP 60 gives factor 0 (it used to be -0.337, a win paying less than the stake)", P.profitFactor("pai_gow_poker", 60) === 0);
  ok("minRtp: Three Card Poker about 50.4, Pai Gow Poker about 69.8", P.minRtp("three_card_poker") > 50.3 && P.minRtp("three_card_poker") < 50.6 && P.minRtp("pai_gow_poker") > 69.7 && P.minRtp("pai_gow_poker") < 69.9);
  ok("the standard tables are unchanged (97.99 -> k 1, 97.33 -> k 0.95)", P.profitFactor("three_card_poker", 97.99) === 1 && P.profitFactor("pai_gow_poker", 97.33) === 0.95);
}

console.log(fails ? `\n${fails} FAILED` : "\nall poker-house tests passed");
process.exit(fails ? 1 : 0);
