-- Cycle HISTORY LOG integrity. Run daily with the other checks in this folder. Must return ZERO rows.
-- (State rules such as target/warning/lock are checked in agent_cycle_integrity.sql.)

-- 1. a cycle's logged commission increments must add up to its real increments
select 'increment_total_mismatch' as problem, c.id as cycle_id, c.agent_id,
       coalesce(i.s, 0)::text as increments_table, coalesce(e.s, 0)::text as event_log
from agent_coin_cycles c
left join (select cycle_id, sum(increment_amount) s from agent_coin_increments group by 1) i on i.cycle_id = c.id
left join (select cycle_id, sum(increment_amount) s from agent_coin_cycle_events
            where event_type = 'commission_increment' group by 1) e on e.cycle_id = c.id
where coalesce(i.s, 0) <> coalesce(e.s, 0)

union all
-- 2. every increment must have its deposit-trigger and commission-increment events
select 'increment_missing_event', i.cycle_id, i.agent_id, i.id::text, null
from agent_coin_increments i
where not exists (select 1 from agent_coin_cycle_events e where e.idempotency_key = 'inc:' || i.id::text || ':trigger')
   or not exists (select 1 from agent_coin_cycle_events e where e.idempotency_key = 'inc:' || i.id::text || ':increment')

union all
-- 3. a locked or settled cycle must have its lock/settlement event
select 'locked_or_settled_missing_event', c.id, c.agent_id, c.status, null
from agent_coin_cycles c
where (c.locked_at  is not null and not exists (select 1 from agent_coin_cycle_events e where e.idempotency_key = 'cycle:' || c.id::text || ':locked'))
   or (c.settled_at is not null and not exists (select 1 from agent_coin_cycle_events e where e.idempotency_key = 'cycle:' || c.id::text || ':settled'));
