import { randomUUID } from "node:crypto";
import { pool, withTx, HttpError } from "../db.js";
import { computeBetSettlement, consensus, labelFor, legResult, priceFrom } from "./odds.js";
import { assertCanPlay } from "../rg/rg.js";
import { SPORT_KEYS, fetchOdds, fetchScores } from "./provider.js";
import { logAdminAudit } from "../audit.js";

const floor2 = (n: number) => Math.floor(n * 100 + 1e-9) / 100;
const STALE_MINUTES = 90;  // odds older than this are not offered

async function limits(c: any): Promise<Record<string, number>> {
  const r = await c.query("select key, value from risk_limits");
  return Object.fromEntries(r.rows.map((x: any) => [x.key, Number(x.value)]));
}

// Only one instance runs a background job at a time (transaction-scoped lock is PgBouncer-safe).
async function exclusive<T>(lockId: number, fn: () => Promise<T>): Promise<T | { skipped: true }> {
  return withTx(async (c) => {
    const got = await c.query("select pg_try_advisory_xact_lock($1) ok", [lockId]);
    if (!got.rows[0].ok) return { skipped: true as const };
    return await fn();
  }, { statementTimeoutMs: 60_000 });
}

// ================= background jobs =================
export const refreshOdds = () => exclusive(7001, async () => {
  const summary: Record<string, any> = {};
  for (const sport of SPORT_KEYS) {
    try {
      const events = await fetchOdds(sport);
      let n = 0;
      for (const ev of events) {
        if (new Date(ev.commence_time).getTime() < Date.now() + 60_000) continue; // pre-match only
        const rows = consensus(ev);
        if (!rows.length) continue;
        await withTx(async (c) => {
          await c.query(
            `insert into sports_events(id, sport_key, league, home, away, commence_time)
             values ($1,$2,$3,$4,$5,$6)
             on conflict (id) do update set league=$3, home=$4, away=$5, commence_time=$6, updated_at=now()
             where sports_events.status = 'upcoming'`,
            [ev.id, sport, ev.sport_title, ev.home_team, ev.away_team, ev.commence_time]);
          for (const r of rows)
            await c.query(
              `insert into sports_odds(event_id, market, line, selection, fair_prob)
               values ($1,$2,$3,$4,$5)
               on conflict (event_id, market, line, selection) do update set fair_prob=$5, updated_at=now()`,
              [ev.id, r.market, r.line, r.selection, r.fair.toFixed(6)]);
        });
        n++;
      }
      summary[sport] = n;
    } catch (e: any) { summary[sport] = "error: " + e.message; }
  }
  return summary;
});

export const settleResults = () => exclusive(7002, async () => {
  const sports = await pool.query(
    "select distinct sport_key from sports_events where status = 'upcoming' and commence_time < now()");
  for (const { sport_key } of sports.rows) {
    try {
      for (const g of await fetchScores(sport_key)) {
        if (!g.completed || !g.scores) continue;
        const h = g.scores.find((s: any) => s.name === g.home_team);
        const a = g.scores.find((s: any) => s.name === g.away_team);
        if (!h || !a) continue;
        await pool.query(
          "update sports_events set status='finished', home_score=$2, away_score=$3, updated_at=now() where id=$1 and status='upcoming'",
          [g.id, parseInt(h.score), parseInt(a.score)]);
      }
    } catch (e) { console.error("scores failed for", sport_key); }
  }
  // matches with no result after 3 days (postponed / cancelled): bets are refunded
  await pool.query("update sports_events set status='void', updated_at=now() where status='upcoming' and commence_time < now() - interval '3 days'");
  return { settled: await settleAll() };
});

// ================= settlement =================
export async function settleAll(): Promise<number> {
  const open = await pool.query(
    `select l.id, l.market, l.line, l.selection, e.status, e.home_score, e.away_score
     from sports_legs l join sports_events e on e.id = l.event_id
     where l.status = 'open' and e.status in ('finished','void')`);
  for (const l of open.rows) {
    const res = l.status === "void" ? "void" : legResult(l.market, Number(l.line), l.selection, l.home_score, l.away_score);
    await pool.query("update sports_legs set status=$2 where id=$1 and status='open'", [l.id, res]);
  }
  const ready = await pool.query(
    `select id from sports_bets b where status = 'open' and (
       exists (select 1 from sports_legs where bet_id = b.id and status = 'lost')
       or not exists (select 1 from sports_legs where bet_id = b.id and status = 'open'))`);
  let n = 0;
  for (const { id } of ready.rows) { if (await settleBet(id)) n++; }
  return n;
}

async function settleBet(id: string): Promise<boolean> {
  return withTx(async (c) => {
    const b = (await c.query("select * from sports_bets where id=$1 and status='open' for update", [id])).rows[0];
    if (!b) return false;
    const legs = (await c.query("select odds, status from sports_legs where bet_id=$1", [id])).rows;
    const stake = Number(b.stake);
    const max = (await limits(c)).max_payout_per_bet;
    const settled = computeBetSettlement(stake, legs, max);
    if (!settled.ready) return false;

    if (settled.status === "lost") {
      await c.query("update sports_bets set status='lost', payout=0, settled_at=now() where id=$1", [id]);
      return true;
    }

    await c.query("update wallets set balance = balance + $2 where user_id = $1", [b.user_id, settled.payout]);
    await c.query(
      `insert into ledger(from_user, to_user, amount, type, ref_id, idempotency_key, created_by)
       values (null, $1, $2, $3, $4, $5, $1)`,
      [b.user_id, settled.payout, settled.status === "won" ? "win" : "refund", id, "sbet-end:" + id]);
    await c.query("update sports_bets set status=$2, payout=$3, settled_at=now() where id=$1", [id, settled.status, settled.payout]);
    return true;
  });
}

// ================= customers =================
export async function listLeagues() {
  const q = await pool.query(
    `select e.sport_key, e.league, count(*)::int events from sports_events e
     where e.status='upcoming' and not e.suspended and e.commence_time > now() + interval '1 minute'
       and exists (select 1 from sports_odds o where o.event_id=e.id and o.market='h2h' and o.updated_at > now() - make_interval(mins => $1))
     group by e.sport_key, e.league order by events desc`, [STALE_MINUTES]);
  return q.rows;
}

export async function listEvents(sportKey?: string) {
  const lim = await limits(pool);
  const ev = await pool.query(
    `select id, sport_key, league, home, away, commence_time from sports_events
     where status='upcoming' and not suspended and commence_time > now() + interval '1 minute'
       and ($1::text is null or sport_key = $1)
     order by commence_time limit 60`, [sportKey ?? null]);
  if (!ev.rowCount) return [];
  const odds = await pool.query(
    `select event_id, market, line, selection, fair_prob from sports_odds
     where event_id = any($1) and updated_at > now() - make_interval(mins => $2)`, [ev.rows.map((e) => e.id), STALE_MINUTES]);
  const by: Record<string, any[]> = {};
  for (const o of odds.rows) (by[o.event_id] ??= []).push(o);
  return ev.rows.map((e) => {
    const m: any = { h2h: {}, dc: {}, totals: {} };
    for (const o of by[e.id] ?? []) {
      const price = priceFrom(Number(o.fair_prob), lim.sports_margin);
      if (o.market === "totals") (m.totals[Number(o.line)] ??= {})[o.selection] = price;
      else m[o.market][o.selection] = price;
    }
    return { id: e.id, league: e.league, home: e.home, away: e.away, start: e.commence_time, markets: m };
  }).filter((e) => e.markets.h2h.home);
}

type LegIn = { eventId: string; market: "h2h" | "dc" | "totals"; line: number; selection: string; odds: number };

export async function placeBet(userId: string, b: { stake: number; legs: LegIn[]; acceptOddsChange: boolean; idempotencyKey?: string }) {
  const ids = b.legs.map((l) => l.eventId);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, "Only one selection per match");
  return withTx(async (c) => {
    if (b.idempotencyKey) {
      const dup = await c.query(
        "select id, total_odds, potential_payout, response_payload from sports_bets where user_id = $1 and idempotency_key = $2 for update",
        [userId, b.idempotencyKey],
      );
      if (dup.rowCount) {
        const curW = await c.query("select balance from wallets where user_id=$1", [userId]);
        const cachedResp = dup.rows[0].response_payload ?? {
          placed: true,
          id: dup.rows[0].id,
          totalOdds: Number(dup.rows[0].total_odds),
          potentialPayout: Number(dup.rows[0].potential_payout),
        };
        return { ...cachedResp, balance: Number(curW.rows[0]?.balance ?? 0), deduplicated: true };
      }
    }

    await assertCanPlay(c, userId);
    const lim = await limits(c);
    if (b.stake < lim.sports_min_stake) throw new HttpError(400, `Minimum stake is ${lim.sports_min_stake}`);
    if (b.stake > lim.max_bet) throw new HttpError(400, `Maximum stake is ${lim.max_bet}`);
    if (b.legs.length > lim.sports_max_legs) throw new HttpError(400, `Maximum ${lim.sports_max_legs} selections`);

    // serialise bets on the same matches so the liability check is exact
    for (const id of [...ids].sort()) await c.query("select pg_advisory_xact_lock(hashtext($1))", [id]);

    const legs: any[] = [], changed: any[] = [];
    for (const l of b.legs) {
      const q = await c.query(
        `select e.home, e.away, o.fair_prob from sports_events e
         join sports_odds o on o.event_id = e.id and o.market=$2 and o.line=$3 and o.selection=$4
          and o.updated_at > now() - make_interval(mins => $5)
         where e.id=$1 and e.status='upcoming' and not e.suspended and e.commence_time > now() + interval '1 minute'`,
        [l.eventId, l.market, l.line, l.selection, STALE_MINUTES]);
      if (!q.rowCount) throw new HttpError(400, "A selection is no longer available");
      const now = priceFrom(Number(q.rows[0].fair_prob), lim.sports_margin);
      if (Math.abs(now - l.odds) > 0.001) changed.push({ eventId: l.eventId, market: l.market, line: l.line, selection: l.selection, was: l.odds, now });
      legs.push({ ...l, odds: now, label: labelFor(l.market, l.line, l.selection, q.rows[0].home, q.rows[0].away) });
    }
    if (changed.length && !b.acceptOddsChange) return { placed: false, changed };

    const total = floor2(legs.reduce((p, l) => p * l.odds, 1));
    const potential = floor2(b.stake * total);
    if (potential > lim.max_payout_per_bet)
      throw new HttpError(400, `Maximum win per bet is ${lim.max_payout_per_bet}. Lower your stake.`);

    for (const l of legs) {   // house exposure on each selection
      const ex = await c.query(
        `select coalesce(sum(b.potential_payout),0) s from sports_legs sl join sports_bets b on b.id = sl.bet_id
         where sl.event_id=$1 and sl.market=$2 and sl.line=$3 and sl.selection=$4 and sl.status='open' and b.status='open'`,
        [l.eventId, l.market, l.line, l.selection]);
      if (Number(ex.rows[0].s) + potential > lim.match_liability_cap)
        throw new HttpError(400, "This selection is closed for new bets right now");
    }

    const w = await c.query("select balance from wallets where user_id=$1 for update", [userId]);
    if (!w.rowCount || Number(w.rows[0].balance) < b.stake) throw new HttpError(400, "Not enough coins");
    const id = randomUUID();
    await c.query(
      `update wallets
       set balance = balance - $2,
           bonus_wagering_remaining = case
             when balance - $2 <= 0 then 0
             else greatest(0, bonus_wagering_remaining - $2)
           end,
           bonus_balance = case
             when balance - $2 <= 0 or bonus_wagering_remaining - $2 <= 0 then 0
             else least(bonus_balance, balance - $2)
           end
       where user_id = $1`,
      [userId, b.stake],
    );
    await c.query(
      `insert into ledger(from_user, to_user, amount, type, ref_id, idempotency_key, created_by)
       values ($1, null, $2, 'bet', $3, $4, $1)`, [userId, b.stake, id, "sbet:" + id]);
    const payload = { placed: true, id, totalOdds: total, potentialPayout: potential, balance: Number(w.rows[0].balance) - b.stake };
    await c.query(
      "insert into sports_bets(id, user_id, stake, total_odds, potential_payout, idempotency_key, response_payload) values ($1,$2,$3,$4,$5,$6,$7::jsonb)",
      [id, userId, b.stake, total, potential, b.idempotencyKey ?? null, JSON.stringify(payload)]);
    for (const l of legs)
      await c.query("insert into sports_legs(bet_id, event_id, market, line, selection, odds, label) values ($1,$2,$3,$4,$5,$6,$7)",
        [id, l.eventId, l.market, l.line, l.selection, l.odds, l.label]);
    return payload;
  });
}

export async function myBets(userId: string) {
  const q = await pool.query(
    `select b.id, b.stake, b.total_odds, b.potential_payout, b.payout, b.status, b.created_at,
       (select json_agg(json_build_object('label', l.label, 'odds', l.odds, 'status', l.status) order by l.id)
          from sports_legs l where l.bet_id = b.id) legs
     from sports_bets b where b.user_id = $1 order by b.created_at desc limit 50`, [userId]);
  return q.rows;
}

// ================= monitoring and manual control =================
export async function exposure() {
  const q = await pool.query(
    `select e.id event_id, e.league, e.home, e.away, e.commence_time, e.suspended, l.market, l.line, l.selection,
            count(*)::int bets, sum(b.potential_payout) payout
     from sports_legs l join sports_bets b on b.id = l.bet_id join sports_events e on e.id = l.event_id
     where l.status='open' and b.status='open'
     group by e.id, l.market, l.line, l.selection order by payout desc limit 50`);
  const t = await pool.query("select coalesce(sum(stake),0) open_stakes, count(*)::int open_bets from sports_bets where status='open'");
  return { totals: t.rows[0], rows: q.rows };
}

export async function awaitingResult() {
  return (await pool.query(
    `select id, league, home, away, commence_time from sports_events
     where status='upcoming' and commence_time < now() - interval '3 hours' order by commence_time limit 50`)).rows;
}

export async function setResult(actor: string, id: string, home: number, away: number, actorRole = "sub_admin") {
  const r = await pool.query(
    "update sports_events set status='finished', home_score=$2, away_score=$3, updated_at=now() where id=$1 and status='upcoming' and commence_time < now()",
    [id, home, away]);
  if (!r.rowCount) throw new HttpError(400, "Match not found, not started, or already finished");
  await pool.query("insert into audit_log(actor, action, details) values ($1,'sports_result',$2)", [actor, JSON.stringify({ id, home, away })]);
  await logAdminAudit(pool, {
    actorId: actor,
    actorRole,
    action: "sports_result",
    targetId: id,
    beforeState: { status: "upcoming" },
    afterState: { status: "finished", home, away },
  });
  return { settled: await settleAll() };
}

export async function voidEvent(actor: string, id: string, actorRole = "sub_admin") {
  const r = await pool.query("update sports_events set status='void', updated_at=now() where id=$1 and status='upcoming'", [id]);
  if (!r.rowCount) throw new HttpError(404, "Match not found or already finished");
  await pool.query("insert into audit_log(actor, action, details) values ($1,'sports_void',$2)", [actor, JSON.stringify({ id })]);
  await logAdminAudit(pool, {
    actorId: actor,
    actorRole,
    action: "sports_void",
    targetId: id,
    beforeState: { status: "upcoming" },
    afterState: { status: "void" },
  });
  return { settled: await settleAll() };
}

export async function suspendEvent(actor: string, id: string, suspended: boolean, actorRole = "sub_admin") {
  const r = await pool.query("update sports_events set suspended=$2 where id=$1 returning id", [id, suspended]);
  if (!r.rowCount) throw new HttpError(404, "Match not found");
  await pool.query("insert into audit_log(actor, action, details) values ($1,'sports_suspend',$2)", [actor, JSON.stringify({ id, suspended })]);
  await logAdminAudit(pool, {
    actorId: actor,
    actorRole,
    action: "sports_suspend",
    targetId: id,
    beforeState: { suspended: !suspended },
    afterState: { suspended },
  });
  return { ok: true };
}
