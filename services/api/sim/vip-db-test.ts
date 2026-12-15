// Database checks for the VIP engine (needs a database with migrations up to 026 applied):
//   DATABASE_URL=postgres://... npx tsx sim/vip-db-test.ts      (skipped when DATABASE_URL is not set)
// Covers: turnover gating, once-per-level payment (also with 8 parallel requests), 3x wagering rollover, bonus ledger rows that do not
// count as deposits, simulated deposits ignored, wallet-locked and promo-off accounts paid nothing and paid later.
import { randomUUID } from "node:crypto";

if (!process.env.DATABASE_URL) { console.log("SKIP vip db test: DATABASE_URL is not set"); process.exit(0); }

const { pool } = await import("../src/lib/db.ts");
const { getVipView, setPromoEnabled } = await import("../src/vip/service.ts");

let fails = 0;
const ok = (name: string, cond: boolean) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fails++; };
const made: string[] = [];

async function customer(): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into users (id, phone, role, status) values ($1, $2, 'customer', 'active')", [id, "+2519" + String(Math.floor(Math.random() * 1e8)).padStart(8, "0")]);
  await pool.query("insert into wallets (user_id) values ($1) on conflict do nothing", [id]);
  made.push(id);
  return id;
}
let seq = 0;
async function deposit(userId: string, amount: number, simulated = false) {
  const dep = randomUUID();
  const agent = await pool.query("select id from users where role in ('agent','super_admin') limit 1");
  const agentId = agent.rows[0]?.id ?? userId;
  await pool.query(
    `insert into deposit_requests (id, customer_id, agent_id, amount, method, reference, status, is_simulated)
     values ($1, $2, $3, $4, 'Telebirr', $5, 'approved', $6)`,
    [dep, userId, agentId, amount, "VIPT" + Date.now() + (seq++), simulated],
  );
  await pool.query(`insert into ledger (from_user, to_user, amount, type, ref_id, idempotency_key, created_by) values (null, $1, $2, 'deposit', $3, $4, $1)`, [userId, amount, dep, "dep:" + dep]);
}
async function bet(userId: string, amount: number) {
  const round = randomUUID();
  await pool.query(`insert into ledger (from_user, to_user, amount, type, ref_id, idempotency_key, created_by) values ($1, null, $2, 'bet', $3, $4, $1)`, [userId, amount, round, "bet:" + round]);
}
const wallet = async (id: string) => (await pool.query("select balance, bonus_balance, bonus_wagering_remaining from wallets where user_id = $1", [id])).rows[0];
const claims = async (id: string) => Number((await pool.query("select count(*) n from vip_level_claims where user_id = $1", [id])).rows[0].n);
const bonusRows = async (id: string) => Number((await pool.query("select count(*) n from ledger where to_user = $1 and type = 'bonus'", [id])).rows[0].n);

try {
  // 1. deposits alone do not unlock a level
  const a = await customer();
  await deposit(a, 3500);
  let v = await getVipView(a);
  ok("deposit without turnover: level 0, no bonus paid", v.level === 0 && (await claims(a)) === 0 && Number((await wallet(a)).bonus_balance) === 0);

  // 2. turnover completes the unlock: 100 wagered unlocks level 1 only
  await bet(a, 100);
  v = await getVipView(a);
  ok("100 wagered: level 1 paid (100 ETB), 3x rollover = 300", v.level === 1 && (await claims(a)) === 1 && Number((await wallet(a)).bonus_balance) === 100 && Number((await wallet(a)).bonus_wagering_remaining) === 300);

  // 3. 3,001 deposited and wagered reaches level 2; reading again pays nothing more
  await bet(a, 2901);
  v = await getVipView(a);
  ok("3,001 deposited and wagered: level 2 reached and paid once (100 + 300)", v.level === 2 && (await claims(a)) === 2 && Number((await wallet(a)).bonus_balance) === 400);
  await getVipView(a); await getVipView(a);
  ok("repeated reads never pay again", (await claims(a)) === 2 && (await bonusRows(a)) === 2 && Number((await wallet(a)).bonus_balance) === 400);
  ok("bonus ledger rows are not deposits (deposit total unchanged)", v.cumulativeDepositEtb === 3500);

  // 4. eight parallel requests pay a new level exactly once
  const b = await customer();
  await deposit(b, 12001); await bet(b, 12001);
  const all = await Promise.all(Array.from({ length: 8 }, () => getVipView(b)));
  ok("8 parallel reads: level 5, five levels paid exactly once (100+300+600+900+1200 = 3,100)", all.every((x) => x.level === 5) && (await claims(b)) === 5 && (await bonusRows(b)) === 5 && Number((await wallet(b)).bonus_balance) === 3100 && Number((await wallet(b)).bonus_wagering_remaining) === 9300);

  // 5. simulated deposits are ignored
  const c = await customer();
  await deposit(c, 5000, true); await bet(c, 5000);
  v = await getVipView(c);
  ok("simulated deposits do not count", v.cumulativeDepositEtb === 0 && v.level === 0 && (await claims(c)) === 0);

  // 6. wallet-locked accounts are not paid; they are paid after the lock is lifted
  const d = await customer();
  await deposit(d, 200); await bet(d, 200);
  await pool.query("update users set wallet_locked = true where id = $1", [d]);
  v = await getVipView(d);
  ok("wallet-locked: level shows, nothing paid, pending 100", v.level === 1 && (await claims(d)) === 0 && v.pendingBonusEtb === 100);
  await pool.query("update users set wallet_locked = false where id = $1", [d]);
  v = await getVipView(d);
  ok("after unlock: paid once", (await claims(d)) === 1 && v.pendingBonusEtb === 0);

  // 7. promo off pays nothing, promo on pays the backlog
  const e = await customer();
  await deposit(e, 150); await bet(e, 150);
  const admin = (await pool.query("select id from users where role = 'super_admin' limit 1")).rows[0]?.id ?? e;
  await setPromoEnabled({ id: admin, role: "super_admin" }, false);
  v = await getVipView(e);
  ok("promo off: no bonus, promoEnabled false", (await claims(e)) === 0 && v.promoEnabled === false);
  await setPromoEnabled({ id: admin, role: "super_admin" }, true);
  await getVipView(e);
  ok("promo back on: backlog paid once", (await claims(e)) === 1);

  // 8. paid claims cannot be edited or removed
  const del = await pool.query("delete from vip_level_claims where user_id = $1", [e]).then(() => "deleted", () => "blocked");
  ok("vip_level_claims is append-only", del === "blocked");
} catch (err) {
  console.log("FAIL unexpected error: " + (err as Error).message);
  fails++;
} finally {
  await pool.end();
}
process.exit(fails ? 1 : 0);
