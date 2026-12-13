-- 022_agent_coin_cycle_state.sql  (additive and idempotent; safe to re-run)
-- Part 3 of the agent 50,000-coin cycle: one READ-ONLY view with the names the API returns. No table or column is added.
-- Requires 017 (cycle tables), 020 (views) and 021 (event log).
--
-- The agent's CURRENT cycle (open or locked), every amount with exactly 2 decimals. Nothing is stored twice:
--   cycle_accumulated          = sum of the cycle's 5% increments
--   remaining_to_50k           = target - cycle_accumulated (never below 0);  overflow = cycle_accumulated - target (never below 0)
--   alert_40k_triggered(+_at)  = alert_on / alert_at
--   is_locked_50k / locked_50k_at = status 'locked' / locked_at
--   lifetime_commission_total  = sum of the increments over every cycle of the agent

CREATE OR REPLACE VIEW agent_coin_cycle_state AS
SELECT s.agent_id,
       s.cycle_id,
       s.cycle_no,
       s.status,
       s.total_increment::numeric(14,2)       AS cycle_accumulated,
       s.target::numeric(14,2)                AS cycle_target,
       s.left_to_fill::numeric(14,2)          AS remaining_to_50k,
       s.overflow::numeric(14,2)              AS overflow,
       s.alert_threshold::numeric(14,2)       AS alert_40k_threshold,
       s.alert_on                             AS alert_40k_triggered,
       s.alert_at                             AS alert_40k_triggered_at,
       (s.status = 'locked')                  AS is_locked_50k,
       s.locked_at                            AS locked_50k_at,
       s.increment_count,
       c.opened_at,
       COALESCE(t.lifetime_increment_coins, 0::numeric)::numeric(14,2) AS lifetime_commission_total
FROM agent_coin_cycle_summary s
JOIN agent_coin_cycles c ON c.id = s.cycle_id
LEFT JOIN agent_coin_agent_totals t ON t.agent_id = s.agent_id
WHERE s.status IN ('open', 'locked');

-- Rollback, if ever needed (nothing else depends on it yet):
--   DROP VIEW IF EXISTS agent_coin_cycle_state;
--   DELETE FROM schema_migrations WHERE name = '022_agent_coin_cycle_state.sql';
