// Integration test against a REAL PostgreSQL database: wallet locks, atomic settlement, turnover ledger, idempotency,
// concurrency, open-round rules, abandoned-round sweep and seed verification for Mines, Limbo, Hi-Lo and RPS.
//
//   createdb akbet_test && for f in ../../db/migrations/*.sql; do psql akbet_test -f $f; done
//   DATABASE_URL=postgres://localhost/akbet_test npm run test:arcade:db
//
// Refuses to run unless DATABASE_URL points at localhost / 127.0.0.1 (it creates users and moves coins).
import { randomUUID } from "node:crypto";

const url = process.env.DATABASE_URL?.trim() ?? "";
if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(url) && !/[?&]host=\/(tmp|var\/run)/i.test(url)) {
  console.error("Refusing to run: DATABASE_URL must be a local database (localhost / 127.0.0.1 / unix socket).");
  process.exit(2);
}

const { pool, HttpError } = await import("../src/db.ts");
const AG = await import("../src/games/arcadePlay.ts");
const G = await import("../src/games/play.ts");
const A = await import("../src/games/arcade.ts");

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
  if (!cond) fails++;
};
const rejects = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return e; } };
const q = (sql: string, args: unknown[] = []) => pool.query(sql, args);
const num = (x: unknown) => Number(x);

async function newPlayer(balance: number) {
  const id = randomUUID();
  await q("insert into users(id, role, email, status) values ($1,'customer',$2,'active')", [id, `t-${id}@test.local`]);
  await q("insert into wallets(user_id, balance) values ($1,$2)", [id, balance]);
  await q("insert into player_limits(user_id, age_confirmed_at) values ($1, now())", [id]);
  return id;
}
const balance = async (id: string) => num((await q("select balance from wallets where user_id=$1", [id])).rows[0].balance);
const ledgerSum = async (id: string, type: string) =>
  num((await q("select coalesce(sum(amount),0) s from ledger where type=$1 and (from_user=$2 or to_user=$2)", [type, id])).rows[0].s);
// wallet == start - bets + wins + refunds, always
async function conserved(id: string, start: number) {
  const b = await balance(id);
  const expect = start - (await ledgerSum(id, "bet")) + (await ledgerSum(id, "win")) + (await ledgerSum(id, "refund"));
  return Math.abs(b - expect) < 0.005;
}

// ================= Limbo =================
{
  const u = await newPlayer(10_000);
  let wins = 0;
  for (let i = 0; i < 40; i++) {
    const r: any = await AG.playLimbo(u, 10, 2, randomUUID());
    if (r.won) wins++;
    if (r.won && r.payout !== 20) ok("limbo win pays bet x target", false);
  }
  ok("limbo 40 bets settle", true, `wins ${wins}`);
  ok("limbo wallet conserved against the ledger", await conserved(u, 10_000));
  ok("limbo turnover: ledger 'bet' sum is exactly 400", (await ledgerSum(u, "bet")) === 400);

  const r: any = await AG.playLimbo(u, 10, 3, "limbo-key-0001");
  ok("limbo response has proof with revealed seed + commitment", !!r.proof?.seed && r.proof.seedHash.length === 64);
  const v: any = await AG.verifyArcadeRound(u, r.roundId);
  ok("limbo round verifies from the database row (jsonb round trip)", v.verified === true && v.proofValid && v.outcomeRecomputed);

  const balBefore = await balance(u);
  const again: any = await AG.playLimbo(u, 10, 3, "limbo-key-0001");
  ok("limbo same idempotency key returns the stored round", again.deduplicated === true && again.roundId === r.roundId);
  ok("limbo same idempotency key does not charge again", (await balance(u)) === balBefore);
  const conflict = await rejects(AG.playLimbo(u, 10, 4, "limbo-key-0001"));
  ok("limbo same key with a different target -> 409 IDEMPOTENCY_CONFLICT", conflict instanceof HttpError && conflict.status === 409 && conflict.code === "IDEMPOTENCY_CONFLICT");
  const conflict2 = await rejects(AG.playLimbo(u, 20, 3, "limbo-key-0001"));
  ok("limbo same key with a different amount -> 409", conflict2 instanceof HttpError && conflict2.status === 409);

  ok("limbo target 1.09 rejected (400)", (await rejects(AG.playLimbo(u, 10, 1.09)) as any)?.status === 400);
  ok("limbo target 100.01 rejected (400)", (await rejects(AG.playLimbo(u, 10, 100.01)) as any)?.status === 400);
  ok("limbo bet below min rejected (400)", (await rejects(AG.playLimbo(u, 1, 2)) as any)?.status === 400);
  ok("limbo bet above max rejected (400)", (await rejects(AG.playLimbo(u, 5000.01, 2)) as any)?.status === 400);
  const broke = await newPlayer(15);
  ok("limbo insufficient coins -> 402 and nothing written", (await rejects(AG.playLimbo(broke, 20, 2)) as any)?.status === 402
    && (await balance(broke)) === 15 && (await q("select 1 from game_rounds where user_id=$1", [broke])).rowCount === 0);

  // 12 identical requests at the same instant
  const racer = await newPlayer(1000);
  const results = await Promise.all(Array.from({ length: 12 }, () => AG.playLimbo(racer, 50, 5, "race-key-00001").catch((e) => e)));
  const okRes = results.filter((x: any) => !(x instanceof Error)) as any[];
  ok("limbo 12 concurrent same-key requests: all succeed with ONE round id", okRes.length === 12 && new Set(okRes.map((x) => x.roundId)).size === 1);
  ok("limbo 12 concurrent same-key requests: exactly one round row", (await q("select 1 from game_rounds where user_id=$1", [racer])).rowCount === 1);
  ok("limbo 12 concurrent same-key requests: charged once", (await ledgerSum(racer, "bet")) === 50 && (await conserved(racer, 1000)));

  // 30 concurrent different bets with balance for 10: never overdraws
  const poor = await newPlayer(100);
  const many = await Promise.all(Array.from({ length: 30 }, () => AG.playLimbo(poor, 10, 1.1).catch((e) => e)));
  const accepted = many.filter((x: any) => !(x instanceof Error)).length;
  const refused402 = many.filter((x: any) => x instanceof HttpError && x.status === 402).length;
  ok("limbo 30 concurrent bets on a wallet of 100: never overdrawn", (await balance(poor)) >= 0 && (await conserved(poor, 100)));
  ok("limbo concurrent bets: every request is either settled or refused with 402", accepted + refused402 === 30, `accepted ${accepted}`);
  ok("limbo concurrent bets: ledger 'bet' rows == accepted bets x 10", (await ledgerSum(poor, "bet")) === accepted * 10);

  // max payout cap
  await q("update risk_limits set value=25 where key='max_payout_per_bet'");
  let capped = true;
  for (let i = 0; i < 60; i++) { const w: any = await AG.playLimbo(u, 100, 100); if (w.payout > 25) capped = false; }
  await q("update risk_limits set value=100000 where key='max_payout_per_bet'");
  ok("limbo payout never exceeds max_payout_per_bet", capped);
}

// ================= Rock Paper Scissors =================
{
  const u = await newPlayer(10_000);
  const seen = { won: 0, push: 0, lost: 0 };
  let shapeOk = true;
  for (let i = 0; i < 60; i++) {
    const r: any = await AG.playRps(u, 10, (["rock", "paper", "scissors"] as const)[i % 3]!, randomUUID());
    seen[r.status as "won" | "push" | "lost"]++;
    if (r.status === "won" && (r.payout !== 19 || r.multiplier !== 1.9)) shapeOk = false;
    if (r.status === "push" && (r.payout !== 10 || r.multiplier !== 1)) shapeOk = false;
    if (r.status === "lost" && r.payout !== 0) shapeOk = false;
    if (!["rock", "paper", "scissors"].includes(r.house)) shapeOk = false;
  }
  ok("rps win pays 1.90x, tie returns the stake, loss pays 0", shapeOk, JSON.stringify(seen));
  ok("rps saw every outcome in 60 rounds", seen.won > 0 && seen.push > 0 && seen.lost > 0);
  ok("rps wallet conserved against the ledger", await conserved(u, 10_000));
  ok("rps turnover counts every stake (60 x 10)", (await ledgerSum(u, "bet")) === 600);
  const r: any = await AG.playRps(u, 10, "rock", "rps-key-000001");
  const v: any = await AG.verifyArcadeRound(u, r.roundId);
  ok("rps round verifies from the database row", v.verified === true);
  const d: any = await AG.playRps(u, 10, "rock", "rps-key-000001");
  ok("rps duplicate key deduplicated", d.deduplicated === true && d.roundId === r.roundId);
  ok("rps different pick on the same key -> 409", (await rejects(AG.playRps(u, 10, "paper", "rps-key-000001")) as any)?.status === 409);
  ok("rps invalid pick -> 400", (await rejects(AG.playRps(u, 10, "lizard" as any)) as any)?.status === 400);
  // another player cannot read my proof
  const other = await newPlayer(100);
  ok("verify is limited to the player's own rounds (404)", (await rejects(AG.verifyArcadeRound(other, r.roundId)) as any)?.status === 404);
}

// ================= Hi-Lo =================
{
  const start = 5000;
  const u = await newPlayer(start);
  const open: any = await AG.hiloStart(u, 100, "hilo-start-0001");
  ok("hilo start deals one card and hides the seed", open.status === "open" && open.cards.length === 1 && !JSON.stringify(open).includes("\"seed\""));
  ok("hilo start debits the stake", (await balance(u)) === start - 100 && open.canCashout === false && open.multiplier === 0);
  const dedup: any = await AG.hiloStart(u, 100, "hilo-start-0001");
  ok("hilo start same key returns the same open round without charging", dedup.roundId === open.roundId && dedup.deduplicated && (await balance(u)) === start - 100);
  const second = await rejects(AG.hiloStart(u, 100, "hilo-start-0002"));
  ok("hilo second open round -> 409 and the stake is not taken", second instanceof HttpError && second.status === 409 && (await balance(u)) === start - 100);
  ok("hilo cashout before any win -> 400", (await rejects(AG.hiloCashout(u, open.roundId)) as any)?.status === 400);
  const active: any[] = await G.activeRounds(u);
  ok("hilo open round appears in /games/active", active.some((a) => a.roundId === open.roundId && a.game === "hilo"));

  const impossible = open.card.rank === 1 ? "lower" : open.card.rank === 13 ? "higher" : null;
  if (impossible) ok("hilo impossible guess (lower on an Ace / higher on a King) -> 400", (await rejects(AG.hiloGuess(u, open.roundId, impossible as any)) as any)?.status === 400);

  // play: skip once, then always take the likeliest guess until it ends
  let view: any = await AG.hiloGuess(u, open.roundId, "skip", "hilo-act-skip-1");
  ok("hilo skip deals a new card for free", view.cards.length === 2 && view.skips === 1 && view.multiplier === 0 && (await balance(u)) === start - 100);
  const skipAgain: any = await AG.hiloGuess(u, open.roundId, "skip", "hilo-act-skip-1");
  ok("hilo skip retry with the same key does not deal another card", skipAgain.cards.length === 2 && skipAgain.deduplicated === true);

  let n = 0, final: any = null;
  while (n++ < 40) {
    const o = view.options;
    const best = (["higher", "lower", "equal"] as const).filter((a) => o[a].available).sort((a, b) => o[b].chance - o[a].chance)[0]!;
    const key = `hilo-act-${n}-xxxx`;
    view = await AG.hiloGuess(u, open.roundId, best, key);
    if (view.status !== "open") { final = view; break; }
    if (view.wins >= 3) {
      final = await AG.hiloCashout(u, open.roundId, "hilo-cash-0001");
      break;
    }
  }
  ok("hilo round settled", !!final && final.status !== "open");
  ok("hilo final response reveals the seed and the full card chain", !!final.proof?.seed && Array.isArray(final.cards) && final.cards.length >= 2);
  ok("hilo wallet conserved against the ledger after settlement", await conserved(u, start));
  const settledRow = (await q("select status, payout, multiplier from game_rounds where id=$1", [open.roundId])).rows[0];
  ok("hilo round row is settled with the same payout the player received", settledRow.status === final.status && num(settledRow.payout) === final.payout);
  const v: any = await AG.verifyArcadeRound(u, open.roundId);
  ok("hilo round verifies from the database row (cards re-derived from the seed)", v.verified === true && v.outcomeRecomputed === true);
  const afterBal = await balance(u);
  const retry: any = final.status === "won" || final.wins > 0
    ? await AG.hiloCashout(u, open.roundId, "hilo-cash-0001").catch((e) => e)
    : await AG.hiloGuess(u, open.roundId, "higher", `hilo-act-${n}-xxxx`).catch((e) => e);
  ok("hilo retry of the finishing action returns the stored result, no second payout", !(retry instanceof Error) ? retry.deduplicated === true && (await balance(u)) === afterBal : (await balance(u)) === afterBal);
  ok("hilo acting on a finished round with a new key -> 400", (await rejects(AG.hiloGuess(u, open.roundId, "skip", "brand-new-key-1")) as any)?.status === 400);
  ok("hilo finished round no longer in /games/active", !(await G.activeRounds(u)).some((a: any) => a.roundId === open.roundId));
  ok("hilo can start a new round after finishing", ((await AG.hiloStart(u, 10)) as any).status === "open");
}

// Hi-Lo: a forced loss and a forced cap
{
  const u = await newPlayer(100_000);
  let lost = false;
  for (let round = 0; round < 60 && !lost; round++) {
    const o: any = await AG.hiloStart(u, 10);
    let view: any = o;
    for (let i = 0; i < 30 && view.status === "open"; i++) {
      const opts = view.options;
      const worst = (["higher", "lower", "equal"] as const).filter((a) => opts[a].available).sort((a, b) => opts[a].chance - opts[b].chance)[0]!;
      const best = (["higher", "lower", "equal"] as const).filter((a) => opts[a].available).sort((a, b) => opts[b].chance - opts[a].chance)[0]!;
      view = await AG.hiloGuess(u, o.roundId, view.wins >= 1 ? worst : best);
    }
    if (view.status === "lost") { lost = true; ok("hilo loss pays 0 and reveals the round", view.payout === 0 && view.multiplier === 0 && !!view.proof?.seed); }
    if (view.status === "open") await AG.hiloCashout(u, o.roundId).catch(() => {});
  }
  ok("hilo loss path exercised", lost);
  ok("hilo wallet conserved after many rounds", await conserved(u, 100_000));
  // max-payout cap auto-cash-out
  await q("update risk_limits set value=30 where key='max_payout_per_bet'");
  let capHit: any = null;
  for (let round = 0; round < 80 && !capHit; round++) {
    const o: any = await AG.hiloStart(u, 20);
    let view: any = o;
    for (let i = 0; i < 12 && view.status === "open"; i++) {
      const opts = view.options;
      const best = (["higher", "lower", "equal"] as const).filter((a) => opts[a].available).sort((a, b) => opts[b].chance - opts[a].chance)[0]!;
      view = await AG.hiloGuess(u, o.roundId, best);
    }
    if (view.status === "won" && view.end === "cap") capHit = view;
    else if (view.status === "open") await AG.hiloCashout(u, o.roundId).catch(() => {});
  }
  await q("update risk_limits set value=100000 where key='max_payout_per_bet'");
  ok("hilo auto-cashes out at the published max payout", !!capHit && capHit.payout <= 30 && capHit.payout >= 20);
}

// Hi-Lo: concurrent actions on one round
{
  const u = await newPlayer(1000);
  const o: any = await AG.hiloStart(u, 50);
  const acts = await Promise.all(Array.from({ length: 6 }, () => AG.hiloGuess(u, o.roundId, "skip").catch((e) => e)));
  const okActs = acts.filter((a: any) => !(a instanceof Error)) as any[];
  const row = (await q("select state from game_rounds where id=$1", [o.roundId])).rows[0].state;
  ok("hilo 6 concurrent skips are serialized (cards = 1 + successful skips)", row.cards.length === 1 + okActs.length && row.skips === okActs.length);
  const settle = await Promise.all([AG.hiloGuess(u, o.roundId, "higher").catch((e) => e), AG.hiloGuess(u, o.roundId, "lower").catch((e) => e), AG.hiloGuess(u, o.roundId, "equal").catch((e) => e)]);
  ok("hilo concurrent guesses never double-pay", (await conserved(u, 1000)) && (await ledgerSum(u, "win")) <= 50 * 100000);
  void settle;
}

// ================= Mines =================
{
  const start = 5000;
  const u = await newPlayer(start);
  const s: any = await G.minesStart(u, 100, 3, "mines-start-0001");
  ok("mines start debits the stake and hides the layout", (await balance(u)) === start - 100 && s.status === "open" && !("mines" in (s as object) && Array.isArray((s as any).mines)));
  const st = (await q("select state from game_rounds where id=$1", [s.roundId])).rows[0].state;
  ok("mines layout is derived from the committed seed", st.derived === true && JSON.stringify(st.mines) === JSON.stringify(A.minesLayout(st.seed, s.roundId, 3)));
  ok("mines seedHash shown at start is sha256(seed)", s.seedHash === (await import("node:crypto")).createHash("sha256").update(st.seed).digest("hex"));
  ok("mines same start key is deduplicated", ((await G.minesStart(u, 100, 3, "mines-start-0001")) as any).deduplicated === true && (await balance(u)) === start - 100);
  ok("mines second open round -> 409", (await rejects(G.minesStart(u, 100, 3, "mines-start-0002")) as any)?.status === 409);
  ok("mines cashout with no picks -> 400", (await rejects(G.minesCashout(u, s.roundId)) as any)?.status === 400);

  const safeTiles = Array.from({ length: 25 }, (_, i) => i).filter((t) => !st.mines.includes(t));
  const p1: any = await G.minesPick(u, s.roundId, safeTiles[0]!);
  ok("mines safe pick returns the live multiplier and the next one", p1.safe === true && p1.picks === 1 && p1.multiplier > 0 && p1.next > p1.multiplier);
  ok("mines same tile twice -> 400", (await rejects(G.minesPick(u, s.roundId, safeTiles[0]!)) as any)?.status === 400);
  const p2: any = await G.minesPick(u, s.roundId, safeTiles[1]!);
  ok("mines multiplier grows with each safe tile", p2.multiplier > p1.multiplier);
  const act: any[] = await G.activeRounds(u);
  ok("mines open round resumes via /games/active with the picks", act.some((a) => a.roundId === s.roundId && a.picks.length === 2));
  const cash: any = await G.minesCashout(u, s.roundId);
  ok("mines cashout pays bet x multiplier", cash.status === "won" && Math.abs(cash.payout - Math.floor(100 * p2.multiplier * 100 + 1e-9) / 100) < 0.005);
  ok("mines wallet conserved", await conserved(u, start));
  const v: any = await AG.verifyArcadeRound(u, s.roundId);
  ok("mines cashed-out round verifies (proof + layout re-derived from seed)", v.verified === true && v.proofValid === true && v.outcomeRecomputed === true);
  ok("mines cashout twice -> 400, no second payout", (await rejects(G.minesCashout(u, s.roundId)) as any)?.status === 400 && (await conserved(u, start)));

  // mine hit
  const s2: any = await G.minesStart(u, 100, 24);
  const st2 = (await q("select state from game_rounds where id=$1", [s2.roundId])).rows[0].state;
  const hit: any = await G.minesPick(u, s2.roundId, st2.mines[0]);
  ok("mines hitting a mine loses the stake and reveals the layout", hit.status === "lost" && hit.payout === 0 && Array.isArray(hit.mines) && hit.mines.length === 24);
  const v2: any = await AG.verifyArcadeRound(u, s2.roundId);
  ok("mines lost round verifies", v2.verified === true && v2.outcomeRecomputed === true);

  // all safe tiles found with 24 mines = 1 safe tile -> auto cash-out
  const s3: any = await G.minesStart(u, 100, 24);
  const st3 = (await q("select state from game_rounds where id=$1", [s3.roundId])).rows[0].state;
  const only = Array.from({ length: 25 }, (_, i) => i).find((t) => !st3.mines.includes(t))!;
  const auto: any = await G.minesPick(u, s3.roundId, only);
  ok("mines clearing every safe tile cashes out automatically", auto.status === "won" && auto.safe === true && auto.payout > 100);

  // mine counts at the edges
  ok("mines start with 1 mine works", ((await G.minesStart(u, 10, 1)) as any).status === "open");
  await G.minesPick(u, ((await G.activeRounds(u)) as any[]).find((a) => a.game === "mines").roundId, 0).catch(() => {});
  ok("mines wallet conserved after edge cases", await conserved(u, start));

  // legacy (pre-seed-derivation) round: proof still checks, layout is reported as not re-computable
  const legacy = randomUUID();
  const { createRoundSeed, signRoundProof } = await import("../src/games/engine.ts");
  const { seed, seedHash } = createRoundSeed();
  const result = { mines: [1, 2, 3], picks: [0] };
  await q(`insert into game_rounds(id,user_id,game_id,bet,payout,multiplier,status,state,result,rtp_used,round_proof,settled_at)
           values ($1,$2,'mines',10,0,0,'lost',$3::jsonb,$4::jsonb,85,$5::jsonb,now())`,
    [legacy, u, JSON.stringify({ mines: [1, 2, 3], picks: [0], m: 3, seed, seedHash }), JSON.stringify(result), JSON.stringify(signRoundProof(seed, legacy, "mines", result, 85))]);
  const lv: any = await AG.verifyArcadeRound(u, legacy);
  ok("legacy mines round: proof valid, layout reported as not re-computable", lv.proofValid === true && lv.outcomeRecomputed === null && lv.verified === true);
}

// ================= Keno (classic / low / high, 20 of 40 drawn; legacy 10-draw without risk) =================
{
  const gs = (await q("select rtp, min_bet, max_bet from game_settings where game_id='keno'")).rows[0];
  ok("keno has a game_settings row (migration 022)", !!gs, gs ? `rtp ${gs.rtp}` : "");
  const rtpCfg = num(gs.rtp), stake = Math.max(10, num(gs.min_bet));
  const u = await newPlayer(100_000);
  const risks = ["classic", "low", "high"] as const;
  let n = 0, shapeOk = true, payOk = true;
  for (let i = 0; i < 60; i++) {
    const risk = risks[i % 3]!, picks = Array.from({ length: 1 + (i % 10) }, (_, j) => 1 + j * 3 + (i % 3)); // 1..10 picks within 1..40
    const r: any = await AG.playKeno(u, stake, picks, randomUUID(), risk);
    n++;
    if (r.drawn?.length !== 20 || r.risk !== risk || r.hitCount !== r.hits.length || r.picks.length !== picks.length) shapeOk = false;
    const table = A.kenoPaytableV2(rtpCfg, picks.length, risk);
    if (r.multiplier !== table[r.hitCount] || r.payout !== Math.round(stake * r.multiplier * 100) / 100) payOk = false;
  }
  ok("keno 60 bets (all risks, 1-10 picks) settle with a 20-number draw", shapeOk && n === 60);
  ok("keno payout = bet x paytable[hits] for the stored rtp", payOk);
  ok("keno wallet conserved against the ledger", await conserved(u, 100_000));
  ok(`keno turnover: ledger 'bet' sum is exactly ${60 * stake}`, (await ledgerSum(u, "bet")) === 60 * stake);
  ok("keno rounds are stored with game_id keno and the rtp used", (await q("select 1 from game_rounds where user_id=$1 and game_id='keno' and rtp_used=$2", [u, rtpCfg])).rowCount === 60);

  // verification from the database row, every risk + the legacy shape
  for (const risk of risks) {
    const r: any = await AG.playKeno(u, stake, [5, 9, 12, 20, 33], randomUUID(), risk);
    const v: any = await AG.verifyArcadeRound(u, r.roundId);
    ok(`keno ${risk} round verifies from the database row`, v.verified === true && v.proofValid && v.outcomeRecomputed && v.payoutConsistent === true);
  }
  const legacy: any = await AG.playKeno(u, stake, [5, 9, 12, 20, 33], randomUUID());
  const lv: any = await AG.verifyArcadeRound(u, legacy.roundId);
  ok("keno legacy 10-draw round (no risk) still plays and verifies", legacy.drawn.length === 10 && lv.verified === true && lv.payoutConsistent === true);

  // tampering with the stored round is caught
  const win: any = await (async () => { for (let i = 0; i < 400; i++) { const r: any = await AG.playKeno(u, stake, [1], randomUUID(), "classic"); if (r.multiplier > 0) return r; } return null; })();
  ok("keno found a winning 1-pick round to tamper with", !!win);
  if (win) {
    await q("update game_rounds set multiplier = multiplier + 1 where id=$1", [win.roundId]);
    const t1: any = await AG.verifyArcadeRound(u, win.roundId);
    ok("keno verify rejects a changed multiplier column", t1.verified === false && t1.payoutConsistent === false && t1.outcomeRecomputed === true);
    await q("update game_rounds set multiplier = multiplier - 1, payout = payout * 2 where id=$1", [win.roundId]);
    const t2: any = await AG.verifyArcadeRound(u, win.roundId);
    ok("keno verify rejects a payout above bet x multiplier", t2.verified === false && t2.payoutConsistent === false);
    await q("update game_rounds set payout = payout / 2 where id=$1", [win.roundId]);
    ok("keno verify passes again once the row is restored", ((await AG.verifyArcadeRound(u, win.roundId)) as any).verified === true);
  }

  // idempotency: same key = stored round, no second charge; different params = 409
  const k: any = await AG.playKeno(u, stake, [3, 7, 11], "keno-key-00001", "high");
  const before = await balance(u);
  const again: any = await AG.playKeno(u, stake, [11, 3, 7], "keno-key-00001", "high"); // same picks, other order
  ok("keno same key (picks in another order) returns the stored round", again.deduplicated === true && again.roundId === k.roundId);
  ok("keno same key does not charge again", (await balance(u)) === before);
  const c1: any = await rejects(AG.playKeno(u, stake, [3, 7, 11], "keno-key-00001", "low"));
  ok("keno same key with another risk level -> 409 IDEMPOTENCY_CONFLICT", c1 instanceof HttpError && c1.status === 409 && c1.code === "IDEMPOTENCY_CONFLICT");
  const c2: any = await rejects(AG.playKeno(u, stake, [3, 7, 12], "keno-key-00001", "high"));
  ok("keno same key with other picks -> 409", c2 instanceof HttpError && c2.status === 409);
  const c3: any = await rejects(AG.playKeno(u, stake, [3, 7, 11], "keno-key-00001"));
  ok("keno same key without risk (legacy) vs with risk -> 409", c3 instanceof HttpError && c3.status === 409);
  ok("keno same key, other amount -> 409", ((await rejects(AG.playKeno(u, stake + 1, [3, 7, 11], "keno-key-00001", "high"))) as any)?.status === 409);

  // input validation: nothing is charged
  const vb = await balance(u);
  ok("keno 0 picks -> 400", ((await rejects(AG.playKeno(u, stake, [], randomUUID(), "classic"))) as any)?.status === 400);
  ok("keno 11 picks -> 400", ((await rejects(AG.playKeno(u, stake, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], randomUUID(), "classic"))) as any)?.status === 400);
  ok("keno duplicate picks -> 400", ((await rejects(AG.playKeno(u, stake, [4, 4], randomUUID(), "classic"))) as any)?.status === 400);
  ok("keno pick 0 / 41 -> 400", ((await rejects(AG.playKeno(u, stake, [0], randomUUID(), "classic"))) as any)?.status === 400 &&
    ((await rejects(AG.playKeno(u, stake, [41], randomUUID(), "classic"))) as any)?.status === 400);
  ok("keno unknown risk level -> 400", ((await rejects(AG.playKeno(u, stake, [1], randomUUID(), "wild" as any))) as any)?.status === 400);
  ok("keno invalid requests charge nothing", (await balance(u)) === vb);

  // concurrency: 12 identical requests = ONE round, charged once
  const racer = await newPlayer(1000);
  const res = await Promise.all(Array.from({ length: 12 }, () => AG.playKeno(racer, 50, [2, 4, 6, 8], "keno-race-0001", "classic").catch((e) => e)));
  const good = res.filter((x: any) => !(x instanceof Error)) as any[];
  ok("keno 12 concurrent same-key requests: all succeed with ONE round id", good.length === 12 && new Set(good.map((x) => x.roundId)).size === 1);
  ok("keno 12 concurrent same-key requests: one round row, charged once", (await q("select 1 from game_rounds where user_id=$1", [racer])).rowCount === 1 &&
    (await ledgerSum(racer, "bet")) === 50 && (await conserved(racer, 1000)));

  // 30 concurrent different bets on a wallet that covers 10: never overdrawn
  const poor = await newPlayer(100);
  const many = await Promise.all(Array.from({ length: 30 }, () => AG.playKeno(poor, 10, [1, 2], randomUUID(), "low").catch((e) => e)));
  const acc = many.filter((x: any) => !(x instanceof Error)).length;
  ok("keno 30 concurrent bets on a wallet of 100: never overdrawn, wallet conserved", (await balance(poor)) >= 0 && (await conserved(poor, 100)));
  ok("keno concurrent bets: every request settled or refused with 402", acc + many.filter((x: any) => x instanceof HttpError && x.status === 402).length === 30 && (await ledgerSum(poor, "bet")) === acc * 10);

  // max payout cap still applies to Keno (high, 10 picks, top prize 1000x)
  await q("update risk_limits set value=25 where key='max_payout_per_bet'");
  let capOk = true;
  const rich = await newPlayer(100_000);
  for (let i = 0; i < 40; i++) { const w: any = await AG.playKeno(rich, stake, [1, 2], randomUUID(), "high"); if (w.payout > 25) capOk = false; }
  await q("update risk_limits set value=100000 where key='max_payout_per_bet'");
  ok("keno payout never exceeds max_payout_per_bet", capOk);
}

// ================= Verify guards =================
{
  const u = await newPlayer(1000);
  const dice: any = await G.playInstant(u, "coinflip", 10, { pick: "heads" });
  ok("verify refuses games outside mines / limbo / hilo / rps (400)", (await rejects(AG.verifyArcadeRound(u, dice.roundId)) as any)?.status === 400);
  const o: any = await AG.hiloStart(u, 10);
  ok("verify refuses an open round (seed not revealed) (400)", (await rejects(AG.verifyArcadeRound(u, o.roundId)) as any)?.status === 400);
  ok("verify unknown round (404)", (await rejects(AG.verifyArcadeRound(u, randomUUID())) as any)?.status === 404);
  ok("classic instant game still works", dice.roundId && typeof dice.balance === "string");
}

// ================= Sweep of abandoned rounds =================
{
  const start = 2000;
  const u = await newPlayer(start);
  const hFresh: any = await AG.hiloStart(u, 100);
  await q("update game_rounds set created_at = now() - interval '30 hours' where id=$1", [hFresh.roundId]);
  const r1 = await G.expireStaleRounds(24);
  ok("sweep refunds an abandoned Hi-Lo round that never won a guess", r1.hiloRefunded >= 1 && (await balance(u)) === start && (await conserved(u, start)));
  const refundRow = (await q("select status, payout from game_rounds where id=$1", [hFresh.roundId])).rows[0];
  ok("sweep marks the refunded Hi-Lo round as push with the stake returned", refundRow.status === "push" && num(refundRow.payout) === 100);
  ok("sweep refund is a 'refund' ledger row, not wagered turnover", (await ledgerSum(u, "refund")) === 100);

  // Hi-Lo with a win, abandoned -> cashed out
  let cashedRound: string | null = null;
  for (let t = 0; t < 40 && !cashedRound; t++) {
    const o: any = await AG.hiloStart(u, 100);
    const opts = o.options;
    const best = (["higher", "lower", "equal"] as const).filter((a) => opts[a].available).sort((a, b) => opts[b].chance - opts[a].chance)[0]!;
    const view: any = await AG.hiloGuess(u, o.roundId, best);
    if (view.status === "open" && view.wins === 1) cashedRound = o.roundId;
  }
  if (cashedRound) {
    const before = await balance(u);
    await q("update game_rounds set created_at = now() - interval '30 hours' where id=$1", [cashedRound]);
    const r2 = await G.expireStaleRounds(24);
    const row = (await q("select status, payout from game_rounds where id=$1", [cashedRound])).rows[0];
    ok("sweep cashes out an abandoned Hi-Lo round at the multiplier reached", r2.hiloCashedOut >= 1 && num(row.payout) > 0 && (await balance(u)) > before - 1e-9 && (await conserved(u, start)));
    const vv: any = await AG.verifyArcadeRound(u, cashedRound);
    ok("swept Hi-Lo round still verifies", vv.verified === true);
  } else ok("sweep cash-out scenario reached", false);

  const m: any = await G.minesStart(u, 100, 3);
  await q("update game_rounds set created_at = now() - interval '30 hours' where id=$1", [m.roundId]);
  const r3 = await G.expireStaleRounds(24);
  ok("sweep still refunds an untouched Mines round", r3.minesRefunded >= 1 && (await conserved(u, start)));
  const mv: any = await AG.verifyArcadeRound(u, m.roundId);
  ok("swept Mines round (expired flag) verifies", mv.verified === true && mv.outcomeRecomputed === true);

  // sweep racing a player action on the same round: no deadlock, wallet stays consistent
  const o2: any = await AG.hiloStart(u, 100);
  await q("update game_rounds set created_at = now() - interval '30 hours' where id=$1", [o2.roundId]);
  const raced = await Promise.all([
    G.expireStaleRounds(24).catch((e) => e),
    AG.hiloGuess(u, o2.roundId, "skip").catch((e) => e),
    G.expireStaleRounds(24).catch((e) => e),
    AG.hiloGuess(u, o2.roundId, "skip").catch((e) => e),
  ]);
  const deadlocks = raced.filter((x: any) => x instanceof Error && (x as any).code === "40P01");
  ok("sweep racing player actions on the same Hi-Lo round: no deadlock", deadlocks.length === 0);
  ok("sweep racing player actions: wallet conserved", await conserved(u, start));
  const left: any[] = (await q("select id from game_rounds where user_id=$1 and status='open'", [u])).rows;
  for (const row of left) await AG.hiloCashout(u, row.id).catch(() => {});
}

// ================= Existing games untouched =================
{
  const u = await newPlayer(1000);
  const c: any = await G.playInstant(u, "coinflip", 10, { pick: "tails" }, "classic-key-001");
  const c2: any = await G.playInstant(u, "coinflip", 10, { pick: "tails" }, "classic-key-001");
  ok("classic coinflip idempotency unchanged", c2.deduplicated === true && c2.roundId === c.roundId);
  const cr: any = await G.crashStart(u, 10);
  ok("classic crash still starts", cr.status === "open" && !!cr.seedHash);
  ok("classic wallet conserved", await conserved(u, 1000));
}

await pool.end();
console.log(fails ? `\n${fails} FAILED` : "\nall arcade integration checks passed");
process.exit(fails ? 1 : 0);
