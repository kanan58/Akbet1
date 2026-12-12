-- 021_agent_coin_cycle_events.sql  (additive and idempotent; safe to re-run)
-- Part 2 of the agent 50,000-coin cycle: the append-only history log, and one view with the names the API returns.
-- Nothing existing is changed. Requires 017 (cycle tables) and 020 (views).
--
-- agent_coin_cycle_events is the audit trail of the cycle engine. One row per event:
--   increment   a customer deposit was completed and 5% of it was added to the cycle
--   alert_40k   the cycle reached 40,000 coins (written once per cycle, in the same transaction as the increment)
--   lock_50k    the cycle reached 50,000 coins and the agent was locked (same transaction as the increment)
--   settle      a Super Admin settled the cycle: it is closed and a new cycle (cycle_no + 1) is opened, unlocked
-- cycle_before / cycle_after are the cycle total (sum of increments) before and after the event.
-- idempotency_key: 'dep:<source>:<deposit id>' for deposit events, the caller's key for a settle.
-- Rows can never be changed or deleted.

CREATE TABLE IF NOT EXISTS agent_coin_cycle_events (
  id               bigserial PRIMARY KEY,
  cycle_id         uuid NOT NULL REFERENCES agent_coin_cycles(id),
  agent_id         uuid NOT NULL REFERENCES users(id),
  event_type       text NOT NULL CHECK (event_type IN ('increment','alert_40k','lock_50k','settle')),
  deposit_source   text CHECK (deposit_source IN ('deposit_requests','agent_deposits')),
  reference_id     uuid,                                   -- the deposit id; for 'settle' the id of the new cycle
  customer_id      uuid REFERENCES users(id),
  deposit_amount   numeric(14,2) CHECK (deposit_amount > 0),
  rate             numeric(6,4),
  increment_amount numeric(14,2) CHECK (increment_amount >= 0),
  cycle_before     numeric(14,2) NOT NULL CHECK (cycle_before >= 0),
  cycle_after      numeric(14,2) NOT NULL CHECK (cycle_after >= 0),
  idempotency_key  text NOT NULL,
  actor_id         uuid REFERENCES users(id),
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idempotency_key, event_type)
);

CREATE INDEX IF NOT EXISTS agent_coin_cycle_events_agent_idx ON agent_coin_cycle_events (agent_id, id DESC);
CREATE INDEX IF NOT EXISTS agent_coin_cycle_events_cycle_idx ON agent_coin_cycle_events (cycle_id, id);

CREATE OR REPLACE FUNCTION forbid_cycle_event_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'agent_coin_cycle_events is append-only'; END $$;

DROP TRIGGER IF EXISTS agent_coin_cycle_events_no_change ON agent_coin_cycle_events;
CREATE TRIGGER agent_coin_cycle_events_no_change
  BEFORE UPDATE OR DELETE ON agent_coin_cycle_events
  FOR EACH ROW EXECUTE FUNCTION forbid_cycle_event_mutation();

-- The agent's CURRENT cycle under the names the API returns. Nothing is stored twice:
--   cycle_accumulated = sum of the cycle's 5% increments, remaining_to_50k = target - cycle_accumulated (never below 0)
--   alert_40k_triggered(+_at) = alert_on / alert_at     is_locked_50k / locked_50k_at = status 'locked' / locked_at
--   lifetime_commission_total = sum of the increments over every cycle of the agent
CREATE OR REPLACE VIEW agent_coin_cycle_state AS
SELECT s.agent_id,
       s.cycle_id,
       s.cycle_no,
       s.status,
       s.total_increment                      AS cycle_accumulated,
       s.target                               AS cycle_target,
       s.left_to_fill                         AS remaining_to_50k,
       s.overflow,
       s.alert_threshold                      AS alert_40k_threshold,
       s.alert_on                             AS alert_40k_triggered,
       s.alert_at                             AS alert_40k_triggered_at,
       (s.status = 'locked')                  AS is_locked_50k,
       s.locked_at                            AS locked_50k_at,
       s.increment_count,
       c.opened_at,
       COALESCE(t.lifetime_increment_coins, 0::numeric) AS lifetime_commission_total
FROM agent_coin_cycle_summary s
JOIN agent_coin_cycles c ON c.id = s.cycle_id
LEFT JOIN agent_coin_agent_totals t ON t.agent_id = s.agent_id
WHERE s.status IN ('open', 'locked');

-- Rollback, if ever needed (nothing else depends on these yet):
--   DROP VIEW IF EXISTS agent_coin_cycle_state;
--   DROP TABLE IF EXISTS agent_coin_cycle_events;
--   DROP FUNCTION IF EXISTS forbid_cycle_event_mutation();
--   DELETE FROM schema_migrations WHERE name = '021_agent_coin_cycle_events.sql';
