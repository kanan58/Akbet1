-- Agent coin cycle integrity. Run daily with the other checks in this folder. Must return ZERO rows.
-- (Non-negative amounts, "40,000 < 50,000", "locked needs locked_at", "one open-or-locked cycle per agent",
-- "one increment per deposit" and "increments are append-only" are enforced by constraints and triggers.)

-- 1. an agent with no open or locked cycle
select u.id as agent_id, 'agent has no open or locked cycle' as problem
from users u
where u.role = 'agent'
  and not exists (select 1 from agent_coin_cycles c where c.agent_id = u.id and c.status in ('open', 'locked'))

union all
-- 2. a cycle that belongs to a user who is not (or no longer) an agent
select c.agent_id, 'cycle belongs to a user who is not an agent'
from agent_coin_cycles c
join users u on u.id = c.agent_id
where u.role <> 'agent'

union all
-- 3. the cycle reached its target but is still open (it should be locked)
select agent_id, 'increments reached target but the cycle is still open'
from agent_coin_cycle_summary
where status = 'open' and total_increment >= target

union all
-- 4. the cycle reached the warning level but no warning was recorded
select agent_id, 'increments reached alert_threshold but alert_on is false'
from agent_coin_cycle_summary
where status = 'open' and total_increment >= alert_threshold and not alert_on

union all
-- 5. an increment booked to a cycle of a different agent
select i.agent_id, 'increment agent_id differs from its cycle agent_id'
from agent_coin_increments i
join agent_coin_cycles c on c.id = i.cycle_id
where c.agent_id <> i.agent_id

union all
-- 6. an increment with no commission_increment event (the log is written by triggers in the same transaction)
select i.agent_id, 'increment has no commission_increment event in agent_coin_cycle_events'
from agent_coin_increments i
where not exists (select 1 from agent_coin_cycle_events e where e.increment_id = i.id and e.event_type = 'commission_increment')

union all
-- 7. a locked cycle with no cycle_locked event
select c.agent_id, 'locked cycle has no cycle_locked event'
from agent_coin_cycles c
where c.status = 'locked'
  and not exists (select 1 from agent_coin_cycle_events e where e.cycle_id = c.id and e.event_type = 'cycle_locked')

union all
-- 8. a settled cycle with no cycle_settled event
select c.agent_id, 'settled cycle has no cycle_settled event'
from agent_coin_cycles c
where c.status = 'settled'
  and not exists (select 1 from agent_coin_cycle_events e where e.cycle_id = c.id and e.event_type = 'cycle_settled')

union all
-- 9. the commission_increment events of a cycle do not add up to its increments
select c.agent_id, 'commission_increment events do not add up to the cycle increments'
from agent_coin_cycles c
where coalesce((select sum(increment_amount) from agent_coin_cycle_events e where e.cycle_id = c.id and e.event_type = 'commission_increment'), 0)
   <> coalesce((select sum(increment_amount) from agent_coin_increments i where i.cycle_id = c.id), 0);
