-- 020_agent_coin_cycle.sql  (additive and idempotent; safe to re-run)
-- Part 1 of the agent 50,000-coin cycle: DATABASE STATE ONLY.
-- The cycle tables already exist (migration 017: agent_coin_cycles, agent_coin_increments, agent_coin_cycle_summary).
-- Progress is NOT stored twice: it is always the sum of the append-only increments, so it cannot drift.
-- This migration only adds two READ-ONLY views that show the state under the names the application will use.
-- No table, column, row or constraint is added or changed.
--
--   remaining toward 50,000        remaining_coins          = target - sum of increments (never below 0)
--   cumulative 5% increment total  cycle_total_coins        = sum of increments in the cycle
--                                  lifetime_increment_coins = sum over all of the agent's cycles
--   40,000 warning flag + time     warning_flag, warning_flagged_at   (alert_on, alert_at)
--   50,000 lock flag + time        lock_flag, locked_at               (status = 'locked', locked_at)

-- the agent's CURRENT cycle (open or locked); at most one row per agent
CREATE OR REPLACE VIEW agent_coin_cycle_current AS
SELECT s.agent_id,
       s.cycle_id,
       s.cycle_no,
       s.status,
       s.target                AS target_coins,
       s.alert_threshold       AS warning_at_coins,
       s.total_increment       AS cycle_total_coins,
       s.left_to_fill          AS remaining_coins,
       s.overflow              AS overflow_coins,
       s.increment_count,
       s.alert_on              AS warning_flag,
       s.alert_at              AS warning_flagged_at,
       (s.status = 'locked')   AS lock_flag,
       s.locked_at
FROM agent_coin_cycle_summary s
WHERE s.status IN ('open', 'locked');

-- cumulative totals per agent across every cycle
CREATE OR REPLACE VIEW agent_coin_agent_totals AS
SELECT s.agent_id,
       count(*)::integer                 AS cycles,
       sum(s.total_increment)            AS lifetime_increment_coins,
       sum(s.increment_count)::integer   AS lifetime_increment_count
FROM agent_coin_cycle_summary s
GROUP BY s.agent_id;

-- Rollback, if ever needed (nothing depends on these yet):
--   DROP VIEW IF EXISTS agent_coin_agent_totals;
--   DROP VIEW IF EXISTS agent_coin_cycle_current;
--   DELETE FROM schema_migrations WHERE name = '020_agent_coin_cycle.sql';
