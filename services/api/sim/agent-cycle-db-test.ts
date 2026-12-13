// Integration test against a REAL PostgreSQL database for the agent 50,000-coin cycle engine. It drives the real deposit
// approval (pay/service.ts approveDeposit -> releaseDepositCoinsInTx), the engine and the settle function:
// exact 5% in SQL, the 40,000 warning, the 50,000 lock in the same transaction, 409 while locked, idempotency,
// concurrency (row locks), the append-only log (written by the triggers of migration 021) and the Super Admin settlement.
//
//   createdb akbet_test && for f in ../../db/migrations/*.sql; do psql akbet_test -f $f; done
//   DATABASE_URL=postgres://localhost/akbet_test npm run test:cycle:db
//
// Refuses to run unless DATABASE_URL points at localhost / 127.0.0.1 (it creates users and moves coins).
// Cycle rows, increments and history are append-only by design, so a test database cannot be cleaned: use a scratch one.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const url = process.env.DATABASE_URL?.trim() ?? "";
if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(url) && !/[?&]host=\/(tmp|var\/run)/i.test(url)) {
  console.error("Refusing to run: DATABASE_URL must be a local database (localhost / 127.0.0.1 / unix socket).");
  process.exit(2);
}

const { pool } = await import("../src/db.ts");
const P = await import("../src/pay/service.ts");
const C = await import("../src/agentCycle/cycle.ts");
const M = await import("../src/agentCycle/math.ts");
const R = await import("../src/agentCycle/routes.ts");

let fails = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? "  " + extra : ""));
  if (!cond) fails++;
};
const q = (sql: string, args: unknown[] = []) => pool.query(sql, args);
const rejects = async (p: Promise<unknown>): Promise<any> => { try { await p; return null; } catch (e: any) { return e ?? new Error("rejected"); } };

// ---------------- fixtures ----------------
async function newUser(role: "agent" | "customer" | "super_admin", balance = 0): Promise<string> {
  const id = randomUUID();
  await q("insert into users(id, role, email, status) values ($1,$2,$3,'active')", [id, role, `cycle-${id}@test.local`]);
  await q("insert into wallets(user_id, balance) values ($1,$2::numeric)", [id, balance]);
  return id;
}
async function newDeposit(agentId: string, customerId: string, amount: string): Promise<string> {
  const id = randomUUID();
  const ref = "CYC" + id.replace(/-/g, "").slice(0, 12).toUpperCase();
  await q(
    `insert into deposit_requests(id, customer_id, agent_id, amount, method, reference, bank_tx_ref)
     values ($1,$2,$3,$4::numeric,'telebirr',$5,$5)`,
    [id, customerId, agentId, amount, ref],
  );
  return id;
}
const approve = (agentId: string, depositId: string) => P.approveDeposit({ id: agentId, role: "agent" }, depositId);
const deposit = async (agentId: string, customerId: string, amount: string) => approve(agentId, await newDeposit(agentId, customerId, amount));
const wallet = async (id: string) => (await q("select balance::text b from wallets where user_id=$1", [id])).rows[0].b as string;
const state = (agentId: string) => C.getAgentCycleState(pool, agentId);
const count = async (sql: string, args: unknown[]) => Number((await q(sql, args)).rows[0].n);
const incrementRows = (agentId: string) => count("select count(*)::int n from agent_coin_increments where agent_id=$1", [agentId]);
const eventRows = (agentId: string, type: string) => count("select count(*)::int n from agent_coin_cycle_events where agent_id=$1 and event_type=$2", [agentId, type]);

const superAdmin = await newUser("super_admin");

// ================= 1. 5% in SQL equals 5% in JS, for awkward amounts =================
{
  const amounts = ["0.01", "0.05", "0.10", "0.20", "1.10", "10.10", "19.99", "333.33", "798999.80", "1234567.89", "99999999.99"];
  let same = true;
  for (const a of amounts) {
    const sqlInc = (await q("select round($1::numeric * 0.0500, 2)::text as i", [a])).rows[0].i;
    if (sqlInc !== M.computeIncrement(a)) { same = false; console.log("  mismatch", a, sqlInc, M.computeIncrement(a)); }
  }
  ok("SQL round(D * 0.0500, 2) equals the JS cents math for 11 amounts", same);
}

// ================= 2. one agent from 0 to the 50,000 lock =================
const A = await newUser("agent", 5_000_000);
const custA = await newUser("customer");
{
  const r1: any = await deposit(A, custA, "1000.00");
  let s = await state(A);
  ok("deposit 1000.00 adds 50.00 (D * 0.05)", r1.cycle.incrementAmount === "50.00" && s.cycleAccumulated === "50.00");
  ok("remaining to 50,000 is 49950.00", s.remainingTo50k === "49950.00");
  ok("customer wallet credited and agent float debited by the deposit", (await wallet(custA)) === "1000.00" && (await wallet(A)) === "4999000.00");
  const ev = (await q("select total_before::text b, total_after::text a, deposit_amount::text d, increment_amount::text i, rate::text r, idempotency_key k, deposit_id, deposit_source from agent_coin_cycle_events where agent_id=$1 and event_type='commission_increment'", [A])).rows[0];
  ok("history row (written by the database trigger): deposit_amount, increment_amount, cycle_before, cycle_after, rate, idempotency key, deposit reference",
    ev.d === "1000.00" && ev.i === "50.00" && ev.b === "0.00" && ev.a === "50.00" && ev.r === "0.0500" && /^inc:.+:increment$/.test(ev.k) && !!ev.deposit_id && ev.deposit_source === "deposit_requests");
  ok("the same deposit also has a deposit_trigger event", (await count("select count(*)::int n from agent_coin_cycle_events where agent_id=$1 and event_type='deposit_trigger' and deposit_id=$2", [A, ev.deposit_id])) === 1);

  await deposit(A, custA, "798999.80");   // +39,949.99 -> 39,999.99
  s = await state(A);
  ok("39,999.99 raises no warning", s.cycleAccumulated === "39999.99" && !s.alert40kTriggered && !s.isLocked50k);

  const r3: any = await deposit(A, custA, "0.20");   // +0.01 -> exactly 40,000.00
  s = await state(A);
  ok("exactly 40,000.00 raises the warning with a timestamp", s.cycleAccumulated === "40000.00" && s.alert40kTriggered && !!s.alert40kTriggeredAt && !s.isLocked50k && r3.cycle.alert40kJustTriggered);
  const firstAlertAt = s.alert40kTriggeredAt;
  ok("one alert_raised history event", (await eventRows(A, "alert_raised")) === 1);

  await new Promise((r) => setTimeout(r, 15));
  await deposit(A, custA, "20000.00");   // +1,000 -> 41,000
  s = await state(A);
  ok("warning is not raised again and its timestamp does not move", s.cycleAccumulated === "41000.00" && s.alert40kTriggeredAt === firstAlertAt && (await eventRows(A, "alert_raised")) === 1);

  await deposit(A, custA, "179999.80");   // +8,999.99 -> 49,999.99
  s = await state(A);
  ok("49,999.99 does not lock", s.cycleAccumulated === "49999.99" && !s.isLocked50k && s.remainingTo50k === "0.01");

  const r6: any = await deposit(A, custA, "0.20");   // +0.01 -> exactly 50,000.00
  s = await state(A);
  ok("exactly 50,000.00 locks the agent with a timestamp, in the same transaction as the deposit",
    s.cycleAccumulated === "50000.00" && s.isLocked50k && !!s.locked50kAt && s.status === "locked" && s.remainingTo50k === "0.00" && r6.cycle.lockedJustNow);
  ok("one cycle_locked history event", (await eventRows(A, "cycle_locked")) === 1);
  ok("the locking deposit itself was completed (customer was credited)", (await wallet(custA)) === "1000000.00");

  // ---- locked: new deposits are rejected, nothing moves ----
  const walletsBefore = [await wallet(custA), await wallet(A)];
  const incBefore = await incrementRows(A);
  const lockedDep = await newDeposit(A, custA, "500.00");
  const err = await rejects(approve(A, lockedDep));
  ok("a locked agent cannot complete a deposit: 409 AGENT_CYCLE_LOCKED", err?.status === 409 && err?.code === "AGENT_CYCLE_LOCKED", `status=${err?.status} code=${err?.code}`);
  ok("rejected deposit moved nothing: wallets, increments and the deposit are unchanged",
    (await wallet(custA)) === walletsBefore[0] && (await wallet(A)) === walletsBefore[1] && (await incrementRows(A)) === incBefore &&
    (await q("select status from deposit_requests where id=$1", [lockedDep])).rows[0].status === "pending");
  ok("isAgentCycleLocked reports the lock (used to refuse new customer deposits)", (await C.isAgentCycleLocked(pool, A)) === true);
}

// ================= 3. one deposit that jumps over both thresholds =================
const B = await newUser("agent", 5_000_000);
const custB = await newUser("customer");
{
  const r: any = await deposit(B, custB, "1100000.00");   // +55,000
  const s = await state(B);
  ok("a deposit worth 55,000 raises the warning AND locks; overflow 5000.00, remaining 0.00",
    r.cycle.alert40kJustTriggered && r.cycle.lockedJustNow && s.isLocked50k && s.alert40kTriggered && s.overflow === "5000.00" && s.remainingTo50k === "0.00");
}

// ================= 4. idempotency =================
const D = await newUser("agent", 5_000_000);
const custD = await newUser("customer");
{
  const depId = await newDeposit(D, custD, "2000.00");
  await approve(D, depId);
  const again = await rejects(approve(D, depId));
  ok("approving the same deposit twice is refused", !!again && (await incrementRows(D)) === 1 && (await state(D)).cycleAccumulated === "100.00");

  // the engine itself: same deposit id twice -> counted once
  const fakeId = randomUUID();
  const call = () => pool.connect().then(async (c) => {
    try {
      await c.query("begin");
      const r = await C.applyDepositIncrementInTx(c, { agentId: D, customerId: custD, source: "deposit_requests", depositId: fakeId, depositAmount: "400.00", actorId: D });
      await c.query("commit");
      return r;
    } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  });
  const first = await call();
  const second = await call();
  ok("engine replay of the same deposit id is counted once (duplicate: true)", !first.duplicate && second.duplicate && second.incrementAmount === first.incrementAmount && (await state(D)).cycleAccumulated === "120.00");

  // concurrency: the same deposit approved twice at once
  const depId2 = await newDeposit(D, custD, "1000.00");
  const both = await Promise.allSettled([approve(D, depId2), approve(D, depId2)]);
  ok("two simultaneous approvals of one deposit: exactly one succeeds", both.filter((x) => x.status === "fulfilled").length === 1);
  ok("...and the cycle counted it once", (await state(D)).cycleAccumulated === "170.00");

  // concurrency: five different deposits at once for one agent
  const ids = await Promise.all([1, 2, 3, 4, 5].map(() => newDeposit(D, custD, "1000.00")));
  const res = await Promise.allSettled(ids.map((id) => approve(D, id)));
  const st = await state(D);
  ok("five simultaneous deposits for one agent all succeed and add up exactly (5 x 50.00)", res.every((x) => x.status === "fulfilled") && st.cycleAccumulated === "420.00");
}

// ================= 5. the lock race: only one of two deposits can cross 50,000 =================
const E = await newUser("agent", 5_000_000);
const custE = await newUser("customer");
{
  await deposit(E, custE, "999800.00");   // +49,990.00 (warning raised)
  const s0 = await state(E);
  ok("agent E sits at 49,990.00 with the warning on", s0.cycleAccumulated === "49990.00" && s0.alert40kTriggered && !s0.isLocked50k);
  const d1 = await newDeposit(E, custE, "200.00");   // +10.00 each
  const d2 = await newDeposit(E, custE, "200.00");
  const res = await Promise.allSettled([approve(E, d1), approve(E, d2)]);
  const okN = res.filter((x) => x.status === "fulfilled").length;
  const rej = res.find((x) => x.status === "rejected") as PromiseRejectedResult | undefined;
  const s1 = await state(E);
  ok("two deposits racing to cross 50,000: one wins and locks, the other gets 409", okN === 1 && rej?.reason?.status === 409 && rej?.reason?.code === "AGENT_CYCLE_LOCKED");
  ok("...and the total is exactly 50,000.00 (the loser added nothing)", s1.cycleAccumulated === "50000.00" && s1.isLocked50k && s1.overflow === "0.00");
}

// ================= 6. Super Admin settlement / reset =================
{
  // role check
  ok("settle is refused for a sub_admin (403)", (() => { try { R.assertSuperAdmin({ user: { role: "sub_admin" } } as any); return false; } catch (e: any) { return e.status === 403; } })());
  ok("settle is refused for an agent (403)", (() => { try { R.assertSuperAdmin({ user: { role: "agent" } } as any); return false; } catch (e: any) { return e.status === 403; } })());
  ok("settle is refused without a user (403)", (() => { try { R.assertSuperAdmin({} as any); return false; } catch (e: any) { return e.status === 403; } })());
  ok("settle is allowed for a super_admin", (() => { try { R.assertSuperAdmin({ user: { role: "super_admin" } } as any); return true; } catch { return false; } })());

  const keyA = "settle-" + randomUUID().slice(0, 12);
  const r: any = await C.settleAgentCycle({ agentId: A, actorId: superAdmin, actorRole: "super_admin", idempotencyKey: keyA, note: "paid out 50,000 coins" });
  ok("settle reports the closed cycle (50,000.00, was locked)", !r.duplicate && r.settledCycle.accumulated === "50000.00" && r.settledCycle.wasLocked && r.settledCycle.cycleNo === 1);
  const n = r.newCycle;
  ok("new cycle 2 starts at 0 with 50,000 remaining, flags and timestamps cleared, agent unlocked",
    n.cycleNo === 2 && n.cycleAccumulated === "0.00" && n.remainingTo50k === "50000.00" && !n.alert40kTriggered && n.alert40kTriggeredAt === null &&
    !n.isLocked50k && n.locked50kAt === null && n.status === "open" && r.agentUnlocked);
  const old = (await q("select status, settled_by, settled_at, settle_note from agent_coin_cycles where agent_id=$1 and cycle_no=1", [A])).rows[0];
  ok("old cycle is settled with who, when and why", old.status === "settled" && old.settled_by === superAdmin && !!old.settled_at && old.settle_note === "paid out 50,000 coins");
  const sev = (await q("select total_before::text b, total_after::text a, actor_id, actor_type, note from agent_coin_cycle_events where agent_id=$1 and event_type='cycle_settled'", [A])).rows[0];
  ok("settle is in the append-only history: cycle_settled with the 50000.00 total, who settled it and why",
    sev.b === "50000.00" && sev.a === "50000.00" && sev.actor_id === superAdmin && sev.actor_type === "super_admin" && sev.note === "paid out 50,000 coins");
  ok("the new cycle's start is logged too (cycle_opened, total 0.00)",
    (await count("select count(*)::int n from agent_coin_cycle_events where agent_id=$1 and event_type='cycle_opened' and cycle_no=2 and total_after=0", [A])) === 1);
  ok("the settle request key is stored (admin_action marker)", (await count("select count(*)::int n from agent_coin_cycle_events where agent_id=$1 and event_type='admin_action' and idempotency_key=$2", [A, "settle:" + keyA])) === 1);

  const rep: any = await C.settleAgentCycle({ agentId: A, actorId: superAdmin, actorRole: "super_admin", idempotencyKey: keyA });
  ok("same idempotency key again: duplicate, still cycle 2, no third cycle", rep.duplicate && rep.newCycle.cycleNo === 2 && (await count("select count(*)::int n from agent_coin_cycles where agent_id=$1", [A])) === 2);
  const conflict = await rejects(C.settleAgentCycle({ agentId: B, actorId: superAdmin, actorRole: "super_admin", idempotencyKey: keyA }));
  ok("same key for a different agent: 409 IDEMPOTENCY_CONFLICT", conflict?.status === 409 && conflict?.code === "IDEMPOTENCY_CONFLICT");
  const none = await rejects(C.settleAgentCycle({ agentId: await newUser("agent"), actorId: superAdmin, actorRole: "super_admin", idempotencyKey: "settle-" + randomUUID().slice(0, 12) }));
  ok("settling an agent with no cycle: 404 NO_ACTIVE_CYCLE", none?.status === 404 && none?.code === "NO_ACTIVE_CYCLE");

  // two simultaneous settle calls with one key
  const keyB = "settle-" + randomUUID().slice(0, 12);
  const both = await Promise.all([1, 2].map(() => C.settleAgentCycle({ agentId: B, actorId: superAdmin, actorRole: "super_admin", idempotencyKey: keyB })));
  ok("two simultaneous settles with one key: one settles, one is the duplicate, only cycle 2 exists",
    both.filter((x) => !x.duplicate).length === 1 && both.filter((x) => x.duplicate).length === 1 &&
    (await count("select count(*)::int n from agent_coin_cycles where agent_id=$1", [B])) === 2 && (await state(B)).cycleNo === 2);

  // deposits work again, and count only in the new cycle
  const rr: any = await deposit(A, custA, "1000.00");
  const s2 = await state(A);
  ok("after settlement the agent completes deposits again; they count in cycle 2 only",
    rr.cycle.cycleNo === 2 && s2.cycleAccumulated === "50.00" && s2.remainingTo50k === "49950.00" && !s2.isLocked50k);
  ok("cycle 1 total is untouched (50000.00) and the lifetime commission total is 50,050.00",
    (await q("select total_increment::text t from agent_coin_cycle_summary where agent_id=$1 and cycle_no=1", [A])).rows[0].t === "50000.00" && s2.lifetimeCommissionTotal === "50050.00");

  // settling an open (not locked) cycle is allowed
  const open: any = await C.settleAgentCycle({ agentId: D, actorId: superAdmin, actorRole: "super_admin", idempotencyKey: "settle-" + randomUUID().slice(0, 12) });
  ok("an open cycle can be settled too (was not locked)", !open.settledCycle.wasLocked && open.newCycle.cycleNo === 2 && open.newCycle.cycleAccumulated === "0.00");
}

// ================= 7. append-only, history and integrity =================
{
  ok("history events cannot be updated", !!(await rejects(q("update agent_coin_cycle_events set note='x' where agent_id=$1", [A]))));
  ok("history events cannot be deleted", !!(await rejects(q("delete from agent_coin_cycle_events where agent_id=$1", [A]))));
  ok("increments cannot be updated", !!(await rejects(q("update agent_coin_increments set increment_amount=1 where agent_id=$1", [A]))));
  ok("increments cannot be deleted", !!(await rejects(q("delete from agent_coin_increments where agent_id=$1", [A]))));
  ok("cycles cannot be deleted", !!(await rejects(q("delete from agent_coin_cycles where agent_id=$1", [A]))));

  const hist = await C.getAgentCycleHistory(pool, A, 50);
  ok("agent history API returns the events newest first", hist.length >= 8 && Number(hist[0].id) > Number(hist[hist.length - 1].id) && hist.some((h: any) => h.eventType === "cycle_settled") && hist.some((h: any) => h.eventType === "cycle_locked"));
  const list = await C.listAgentCycleStates(pool);
  const rowB = list.find((x: any) => x.agentId === B);
  ok("Super Admin list includes the agents with cycle state", !!rowB && rowB.cycle.cycleNo === 2 && list.some((x: any) => x.agentId === A));

  const sql = readFileSync(new URL("../../../db/checks/agent_cycle_integrity.sql", import.meta.url), "utf8").trim().replace(/;\s*$/, "");
  const bad = (await q(sql)).rows.filter((x: any) => [A, B, D, E].includes(x.agent_id));
  ok("integrity check returns no problems for the test agents", bad.length === 0, bad.length ? JSON.stringify(bad) : "");
}

await pool.end();
process.exit(fails ? 1 : 0);
