// House-Banked Poker against a REAL PostgreSQL database: wallet locks, atomic settlement, turnover ledger,
// idempotency, concurrency, open-round rules, abandoned hands and /games/verify.
//
//   createdb akbet_test && for f in ../../db/migrations/*.sql; do psql akbet_test -f $f; done
//   DATABASE_URL=postgres://localhost/akbet_test npm run test:poker-house:db
//
// Refuses to run unless DATABASE_URL points at localhost / 127.0.0.1 (it creates users and moves coins).
import { randomUUID } from "node:crypto";

const url = process.env.DATABASE_URL?.trim() ?? "";
if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(url) && !/[?&]host=\/(tmp|var\/run)/i.test(url)) {
  console.error("Refusing to run: DATABASE_URL must be a local database (localhost / 127.0.0.1 / unix socket).");
  process.exit(2);
}

const { pool } = await import("../src/db.ts");
const AG = await import("../src/games/arcadePlay.ts");
const G = await import("../src/games/play.ts");
const PG = await import("../src/games/pokerPlay.ts");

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
const conserved = async (id: string, start: number) =>
  Math.abs((await balance(id)) - (start - (await ledgerSum(id, "bet")) + (await ledgerSum(id, "win")) + (await ledgerSum(id, "refund")))) < 0.005;
const rounds = async (id: string) => num((await q("select count(*) n from game_rounds where user_id=$1", [id])).rows[0].n);

// ---------------- Three Card Poker ----------------
{
  const u = await newPlayer(1000);
  const [a, b] = await Promise.all([PG.pokerDeal(u, "three_card_poker", 10, "deal-key-3cp"), PG.pokerDeal(u, "three_card_poker", 10, "deal-key-3cp")]) as any[];
  ok("double-tapped deal: one hand, one charge", a.roundId === b.roundId && (await balance(u)) === 990 && (await rounds(u)) === 1);
  ok("open hand shows 3 own cards and seedHash, no seed or dealer cards",
    a.cards.length === 3 && !!a.seedHash && !/"seed"|"dealer"|"proof"/.test(JSON.stringify(a)));
  const active: any[] = await G.activeRounds(u) as any;
  ok("open hand resumes from /games/active without secrets", active.length === 1 && !/"seed"|"dealer"/.test(JSON.stringify(active)));
  ok("a second open hand is refused and not charged",
    (await rejects(PG.pokerDeal(u, "three_card_poker", 10, randomUUID())))?.status === 409 && (await balance(u)) === 990);
  ok("verify refuses an open hand", (await rejects(AG.verifyArcadeRound(u, a.roundId)))?.status === 400);
  ok("Pai Gow action on a 3CP round is refused", (await rejects(PG.paiGowHouseWay(u, a.roundId)))?.status === 404);

  const [p1, p2] = await Promise.all([PG.threeCardPlay(u, a.roundId, "play-key-3cp"), PG.threeCardPlay(u, a.roundId, "play-key-3cp")]) as any[];
  ok("double-tapped play: one Play bet, same result", p1.payout === p2.payout && (await ledgerSum(u, "bet")) === 20 && p1.bet === 20);
  ok("seed and dealer cards are revealed after the hand", !!p1.proof.seed && p1.dealer.length === 3);
  ok("wallet conserved against the ledger", await conserved(u, 1000));
  const row = (await q("select bet, payout, status from game_rounds where id=$1", [a.roundId])).rows[0];
  ok("round row holds ante + play and the payout", num(row.bet) === 20 && num(row.payout) === p1.payout && row.status === p1.status);
  ok("same key with a different decision is a conflict", (await rejects(PG.pokerFold(u, "three_card_poker", a.roundId, "play-key-3cp")))?.code === "IDEMPOTENCY_CONFLICT");
  ok("a finished hand cannot be played again", (await rejects(PG.threeCardPlay(u, a.roundId, randomUUID())))?.status === 400);
  ok("deal key retried after settlement returns the result", ((await PG.pokerDeal(u, "three_card_poker", 10, "deal-key-3cp")) as any).payout === p1.payout && (await rounds(u)) === 1);
  ok("deal key reused with another ante is a conflict", (await rejects(PG.pokerDeal(u, "three_card_poker", 20, "deal-key-3cp")))?.code === "IDEMPOTENCY_CONFLICT");
  const v: any = await AG.verifyArcadeRound(u, a.roundId);
  ok("/games/verify re-derives the deck and checks the played hand", v.verified && v.deck.length === 52);
  ok("another player cannot verify it", (await rejects(AG.verifyArcadeRound(await newPlayer(0), a.roundId)))?.status === 404);

  const f: any = await PG.pokerDeal(u, "three_card_poker", 10, randomUUID());
  const before = await balance(u);
  const r: any = await PG.pokerFold(u, "three_card_poker", f.roundId);
  ok("fold: ante lost, nothing else charged, verifiable", r.payout === 0 && r.status === "lost" && (await balance(u)) === before && ((await AG.verifyArcadeRound(u, f.roundId)) as any).verified);
}
{
  const u = await newPlayer(19);
  ok("3CP needs ante + Play bet to deal", (await rejects(PG.pokerDeal(u, "three_card_poker", 10)))?.status === 402 && (await balance(u)) === 19);
  const w = await newPlayer(20);
  const d: any = await PG.pokerDeal(w, "three_card_poker", 10);
  await q("update wallets set balance = 5 where user_id=$1", [w]);
  ok("play without enough coins fails and leaves the hand open",
    (await rejects(PG.threeCardPlay(w, d.roundId)))?.status === 402 && (await balance(w)) === 5 &&
    (await q("select status from game_rounds where id=$1", [d.roundId])).rows[0].status === "open");
}

// ---------------- Pai Gow Poker ----------------
{
  const u = await newPlayer(10_000);
  const d: any = await PG.pokerDeal(u, "pai_gow_poker", 100, randomUUID());
  ok("Pai Gow deals 7 cards", d.cards.length === 7);
  const P = await import("../src/games/poker.ts");
  const cards = d.cards.map(P.cardIndex) as number[];
  let foul: [number, number] | null = null;
  for (let i = 0; i < 7 && !foul; i++) for (let j = i + 1; j < 7 && !foul; j++)
    if (!P.isLegalSplit(P.splitByLow(cards, [i, j]))) foul = [i, j];
  if (foul) ok("a foul split is refused and the hand stays open", (await rejects(PG.paiGowSet(u, d.roundId, foul)))?.code === "FOUL_HAND");
  const low = P.houseWay(cards).low.map((c) => cards.indexOf(c));
  const r: any = await PG.paiGowSet(u, d.roundId, [...low].reverse(), "set-key-pg01");
  const again: any = await PG.paiGowSet(u, d.roundId, low, "set-key-pg01");
  ok("set settles once; retry returns the same result", again.deduplicated && again.payout === r.payout && (await ledgerSum(u, "win")) === r.payout);
  ok("Pai Gow pays 195 / 100 / 0", [195, 100, 0].includes(r.payout));
  ok("set hand verifies", ((await AG.verifyArcadeRound(u, d.roundId)) as any).verified);

  let pushes = 0, allVerified = true;
  for (let i = 0; i < 30; i++) {
    const x: any = await PG.pokerDeal(u, "pai_gow_poker", 10, randomUUID());
    const y: any = await PG.paiGowHouseWay(u, x.roundId);
    if (y.status === "push") pushes++;
    if (!((await AG.verifyArcadeRound(u, x.roundId)) as any).verified) allVerified = false;
  }
  ok("30 house-way hands settle and verify", allVerified, `pushes ${pushes}`);
  ok("wallet conserved; turnover is exactly what was staked", (await conserved(u, 10_000)) && (await ledgerSum(u, "bet")) === 400);
}

// ---------------- admin RTP, locked wallet, abandoned hands ----------------
{
  const u = await newPlayer(1000);
  const d: any = await PG.pokerDeal(u, "three_card_poker", 10);
  await q("update game_settings set rtp = 90 where game_id='three_card_poker'");
  await q("update users set wallet_locked = true where id=$1", [u]);
  ok("a locked wallet cannot add the Play bet", (await rejects(PG.threeCardPlay(u, d.roundId)))?.code === "WALLET_LOCKED");
  await q("update users set wallet_locked = false where id=$1", [u]);
  const r: any = await PG.threeCardPlay(u, d.roundId);
  ok("an RTP change does not affect the hand in progress", r.k === 1 && r.proof.rtpUsed === 97.99);
  const n: any = await PG.pokerDeal(u, "three_card_poker", 10);
  const s: any = await PG.threeCardPlay(u, n.roundId);
  ok("the next hand uses the new RTP", s.k < 1 && s.proof.rtpUsed === 90, `k ${s.k}`);
  await q("update game_settings set rtp = 97.99 where game_id='three_card_poker'");
}
{
  const u = await newPlayer(1000);
  const a: any = await PG.pokerDeal(u, "three_card_poker", 10);
  const b: any = await PG.pokerDeal(u, "pai_gow_poker", 10);
  await q("update game_rounds set created_at = now() - interval '2 days' where user_id=$1", [u]);
  await G.expireStaleRounds(24);
  const rows = (await q("select id, status, result from game_rounds where user_id=$1", [u])).rows;
  const by = (id: string) => rows.find((x) => x.id === id)!;
  ok("abandoned 3CP hand is folded, Pai Gow is set the house way",
    by(a.roundId).status === "lost" && by(a.roundId).result.decision === "fold" && by(b.roundId).status !== "open" && by(b.roundId).result.decision === "house_way");
  ok("abandoned hands leave the wallet conserved", await conserved(u, 1000));
}

await pool.end();
console.log(fails ? `\n${fails} FAILED` : "\nall poker-house db tests passed");
process.exit(fails ? 1 : 0);
