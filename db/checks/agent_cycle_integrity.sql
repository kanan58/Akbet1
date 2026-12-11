-- Agent coin cycle integrity. Run daily with the other checks in this folder. Must return ZERO rows.
-- (The flag/timestamp pairs and the non-negative totals are enforced by table constraints, so they are not repeated here.)

-- 1. an agent without a cycle row
select u.id as agent_id, 'agent has no agent_coin_cycles row' as problem
from users u
left join agent_coin_cycles c on c.agent_id = u.id
where u.role = 'agent' and c.agent_id is null

union all
-- 2. a cycle row for a user who is not (or no longer) an agent
select c.agent_id, 'cycle row belongs to a user who is not an agent'
from agent_coin_cycles c
join users u on u.id = c.agent_id
where u.role <> 'agent'

union all
-- 3. the cycle reached its target but the agent was not locked
select agent_id, 'cycle_total_coins reached target_coins but lock_flag is false'
from agent_coin_cycles
where cycle_total_coins >= target_coins and not lock_flag

union all
-- 4. the cycle reached the warning level but no warning was recorded
select agent_id, 'cycle_total_coins reached warning_at_coins but warning_flag is false'
from agent_coin_cycles
where cycle_total_coins >= warning_at_coins and not warning_flag and not lock_flag;
