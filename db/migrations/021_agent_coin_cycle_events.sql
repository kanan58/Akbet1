-- 021_agent_coin_cycle_events.sql  (idempotent; safe to re-run)
--
-- Adds the missing piece of the Agent & Super Admin coin cycle system (017_agent_coin_cycles.sql; views in 020_agent_coin_cycle.sql):
-- ONE append-only history log of everything that happens to a cycle:
--   deposit_trigger       a customer deposit that triggered an increment
--   commission_increment  the rate-based (5%) increment it added to the cycle, with before/after totals
--   alert_raised          cycle reached the alert threshold (40,000)
--   cycle_locked          cycle reached the target (50,000) and was locked
--   cycle_settled         super admin settled the cycle (who, note, top-up ledger id)
--   cycle_opened          a cycle started (the first one, or the reset after a settlement)
--   admin_action / system_action  manual entries, written with log_agent_coin_cycle_action()
--
-- The log fills itself: AFTER-triggers on agent_coin_increments and agent_coin_cycles copy each change
-- into it, so the API code that writes those tables needs no change. Existing tables, columns and data
-- are NOT altered. Existing rows are backfilled once (idempotent, flagged "backfilled" in metadata).
-- Depends on 017 (tables) only. Per-agent totals already come from the views in 020_agent_coin_cycle.sql.
--
-- No BEGIN/COMMIT: scripts/migrate.mjs already wraps every file in a transaction.

-- ============================================================================
-- 1. Append-only event log
-- ============================================================================
CREATE TABLE IF NOT EXISTS agent_coin_cycle_events (
  id               bigserial PRIMARY KEY,
  cycle_id         uuid    NOT NULL REFERENCES agent_coin_cycles(id),
  agent_id         uuid    NOT NULL REFERENCES users(id),
  cycle_no         integer NOT NULL CHECK (cycle_no > 0),
  event_type       text    NOT NULL CHECK (event_type IN (
                     'cycle_opened', 'deposit_trigger', 'commission_increment', 'alert_raised',
                     'cycle_locked', 'cycle_settled', 'admin_action', 'system_action')),
  actor_type       text    NOT NULL DEFAULT 'system'
                     CHECK (actor_type IN ('system', 'customer', 'agent', 'sub_admin', 'super_admin')),
  actor_id         uuid    REFERENCES users(id),               -- NULL = system
  increment_id     bigint  REFERENCES agent_coin_increments(id),
  deposit_source   text,
  deposit_id       uuid,
  deposit_amount   numeric(14,2) CHECK (deposit_amount   IS NULL OR deposit_amount   >= 0),
  rate             numeric(6,4)  CHECK (rate             IS NULL OR (rate >= 0 AND rate <= 1)),
  increment_amount numeric(14,2) CHECK (increment_amount IS NULL OR increment_amount >= 0),
  total_before     numeric(14,2),                                -- cycle increment total before this event
  total_after      numeric(14,2),                                -- ... and after it
  left_to_fill     numeric(14,2),                                -- target - total_after (never below 0)
  status_before    text,
  status_after     text,
  note             text,
  metadata         jsonb   NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key  text    NOT NULL UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_coin_cycle_events_agent_idx ON agent_coin_cycle_events (agent_id, id DESC);
CREATE INDEX IF NOT EXISTS agent_coin_cycle_events_cycle_idx ON agent_coin_cycle_events (cycle_id, id);
CREATE INDEX IF NOT EXISTS agent_coin_cycle_events_type_idx  ON agent_coin_cycle_events (event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_coin_cycle_events_incr_idx  ON agent_coin_cycle_events (increment_id) WHERE increment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION forbid_agent_coin_event_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'agent_coin_cycle_events is append-only (% blocked)', TG_OP;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS agent_coin_cycle_events_no_change ON agent_coin_cycle_events;
CREATE TRIGGER agent_coin_cycle_events_no_change BEFORE UPDATE OR DELETE ON agent_coin_cycle_events
  FOR EACH ROW EXECUTE FUNCTION forbid_agent_coin_event_mutation();

DROP TRIGGER IF EXISTS agent_coin_cycle_events_no_truncate ON agent_coin_cycle_events;
CREATE TRIGGER agent_coin_cycle_events_no_truncate BEFORE TRUNCATE ON agent_coin_cycle_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_agent_coin_event_mutation();

-- ============================================================================
-- 2. Automatic logging (AFTER triggers on the existing cycle tables)
--    Idempotency keys: inc:<id>:trigger | inc:<id>:increment | cycle:<id>:opened|alert|locked|settled
-- ============================================================================

-- 2a. every new increment = a deposit trigger + a commission increment
CREATE OR REPLACE FUNCTION agent_coin_log_increment() RETURNS trigger AS $$
DECLARE
  v_cycle  agent_coin_cycles;
  v_after  numeric(14,2);
  v_before numeric(14,2);
BEGIN
  SELECT * INTO v_cycle FROM agent_coin_cycles WHERE id = NEW.cycle_id;
  SELECT COALESCE(SUM(increment_amount), 0) INTO v_after
    FROM agent_coin_increments WHERE cycle_id = NEW.cycle_id;      -- includes NEW (AFTER trigger)
  v_before := v_after - NEW.increment_amount;

  INSERT INTO agent_coin_cycle_events
    (cycle_id, agent_id, cycle_no, event_type, actor_type, increment_id, deposit_source, deposit_id,
     deposit_amount, rate, total_before, total_after, left_to_fill, status_before, status_after,
     idempotency_key, created_at)
  VALUES
    (NEW.cycle_id, NEW.agent_id, v_cycle.cycle_no, 'deposit_trigger', 'system', NEW.id, NEW.deposit_source, NEW.deposit_id,
     NEW.deposit_amount, NEW.rate, v_before, v_before, GREATEST(v_cycle.target - v_before, 0), v_cycle.status, v_cycle.status,
     'inc:' || NEW.id::text || ':trigger', NEW.created_at)
  ON CONFLICT (idempotency_key) DO NOTHING;

  INSERT INTO agent_coin_cycle_events
    (cycle_id, agent_id, cycle_no, event_type, actor_type, increment_id, deposit_source, deposit_id,
     deposit_amount, rate, increment_amount, total_before, total_after, left_to_fill, status_before, status_after,
     idempotency_key, created_at)
  VALUES
    (NEW.cycle_id, NEW.agent_id, v_cycle.cycle_no, 'commission_increment', 'system', NEW.id, NEW.deposit_source, NEW.deposit_id,
     NEW.deposit_amount, NEW.rate, NEW.increment_amount, v_before, v_after, GREATEST(v_cycle.target - v_after, 0), v_cycle.status, v_cycle.status,
     'inc:' || NEW.id::text || ':increment', NEW.created_at)
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS agent_coin_increments_log_ai ON agent_coin_increments;
CREATE TRIGGER agent_coin_increments_log_ai AFTER INSERT ON agent_coin_increments
  FOR EACH ROW EXECUTE FUNCTION agent_coin_log_increment();

-- 2b. a cycle opens (first cycle, or the new cycle after a settlement = the reset)
CREATE OR REPLACE FUNCTION agent_coin_log_cycle_open() RETURNS trigger AS $$
BEGIN
  INSERT INTO agent_coin_cycle_events
    (cycle_id, agent_id, cycle_no, event_type, actor_type, total_before, total_after, left_to_fill,
     status_after, idempotency_key, created_at)
  VALUES
    (NEW.id, NEW.agent_id, NEW.cycle_no, 'cycle_opened', 'system', 0, 0, NEW.target,
     NEW.status, 'cycle:' || NEW.id::text || ':opened', NEW.opened_at)
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS agent_coin_cycles_log_ai ON agent_coin_cycles;
CREATE TRIGGER agent_coin_cycles_log_ai AFTER INSERT ON agent_coin_cycles
  FOR EACH ROW EXECUTE FUNCTION agent_coin_log_cycle_open();

-- 2c. alert (40,000) / lock (50,000) / settlement
CREATE OR REPLACE FUNCTION agent_coin_log_cycle_change() RETURNS trigger AS $$
DECLARE
  v_total numeric(14,2);
  v_left  numeric(14,2);
  v_role  text;
BEGIN
  SELECT COALESCE(SUM(increment_amount), 0) INTO v_total FROM agent_coin_increments WHERE cycle_id = NEW.id;
  v_left := GREATEST(NEW.target - v_total, 0);

  IF NEW.alert_on AND NOT OLD.alert_on THEN
    INSERT INTO agent_coin_cycle_events
      (cycle_id, agent_id, cycle_no, event_type, actor_type, total_before, total_after, left_to_fill,
       status_before, status_after, note, idempotency_key, created_at)
    VALUES
      (NEW.id, NEW.agent_id, NEW.cycle_no, 'alert_raised', 'system', v_total, v_total, v_left,
       OLD.status, NEW.status, 'alert threshold ' || NEW.alert_threshold::text || ' reached',
       'cycle:' || NEW.id::text || ':alert', COALESCE(NEW.alert_at, now()))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF NEW.status = 'locked' AND OLD.status <> 'locked' THEN
    INSERT INTO agent_coin_cycle_events
      (cycle_id, agent_id, cycle_no, event_type, actor_type, total_before, total_after, left_to_fill,
       status_before, status_after, note, idempotency_key, created_at)
    VALUES
      (NEW.id, NEW.agent_id, NEW.cycle_no, 'cycle_locked', 'system', v_total, v_total, v_left,
       OLD.status, NEW.status, 'target ' || NEW.target::text || ' reached; agent locked until settlement',
       'cycle:' || NEW.id::text || ':locked', COALESCE(NEW.locked_at, now()))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  IF NEW.status = 'settled' AND OLD.status <> 'settled' THEN
    SELECT role INTO v_role FROM users WHERE id = NEW.settled_by;
    INSERT INTO agent_coin_cycle_events
      (cycle_id, agent_id, cycle_no, event_type, actor_type, actor_id, total_before, total_after, left_to_fill,
       status_before, status_after, note, metadata, idempotency_key, created_at)
    VALUES
      (NEW.id, NEW.agent_id, NEW.cycle_no, 'cycle_settled', COALESCE(v_role, 'system'), NEW.settled_by, v_total, v_total, v_left,
       OLD.status, NEW.status, NEW.settle_note,
       jsonb_build_object('target', NEW.target, 'alert_threshold', NEW.alert_threshold,
                          'topup_ledger_id', NEW.topup_ledger_id, 'opened_at', NEW.opened_at),
       'cycle:' || NEW.id::text || ':settled', COALESCE(NEW.settled_at, now()))
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN NULL;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS agent_coin_cycles_log_au ON agent_coin_cycles;
CREATE TRIGGER agent_coin_cycles_log_au AFTER UPDATE ON agent_coin_cycles
  FOR EACH ROW EXECUTE FUNCTION agent_coin_log_cycle_change();

-- ============================================================================
-- 3. Manual admin / system entries
--    SELECT log_agent_coin_cycle_action(<cycle uuid>, <actor uuid or NULL>, 'admin_action', 'note', '{"k":"v"}');
-- ============================================================================
CREATE OR REPLACE FUNCTION log_agent_coin_cycle_action(
  p_cycle_id        uuid,
  p_actor_id        uuid,
  p_event_type      text  DEFAULT 'admin_action',
  p_note            text  DEFAULT NULL,
  p_metadata        jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key text  DEFAULT NULL
) RETURNS bigint AS $$
DECLARE
  v_cycle agent_coin_cycles;
  v_total numeric(14,2);
  v_role  text;
  v_id    bigint;
BEGIN
  IF p_event_type NOT IN ('admin_action', 'system_action') THEN
    RAISE EXCEPTION 'event type must be admin_action or system_action';
  END IF;
  SELECT * INTO v_cycle FROM agent_coin_cycles WHERE id = p_cycle_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'cycle % not found', p_cycle_id;
  END IF;
  SELECT COALESCE(SUM(increment_amount), 0) INTO v_total FROM agent_coin_increments WHERE cycle_id = p_cycle_id;
  SELECT role INTO v_role FROM users WHERE id = p_actor_id;

  INSERT INTO agent_coin_cycle_events
    (cycle_id, agent_id, cycle_no, event_type, actor_type, actor_id, total_before, total_after, left_to_fill,
     status_before, status_after, note, metadata, idempotency_key)
  VALUES
    (p_cycle_id, v_cycle.agent_id, v_cycle.cycle_no, p_event_type, COALESCE(v_role, 'system'), p_actor_id,
     v_total, v_total, GREATEST(v_cycle.target - v_total, 0), v_cycle.status, v_cycle.status,
     p_note, COALESCE(p_metadata, '{}'::jsonb), COALESCE(NULLIF(p_idempotency_key, ''), gen_random_uuid()::text))
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_id;
  RETURN v_id;                                   -- NULL when the idempotency key was already used
END $$ LANGUAGE plpgsql;

-- ============================================================================
-- 4. One-time backfill of history that already exists (re-runs insert nothing new)
-- ============================================================================
-- cycles opened
INSERT INTO agent_coin_cycle_events
  (cycle_id, agent_id, cycle_no, event_type, actor_type, total_before, total_after, left_to_fill,
   status_after, metadata, idempotency_key, created_at)
SELECT c.id, c.agent_id, c.cycle_no, 'cycle_opened', 'system', 0, 0, c.target,
       'open', '{"backfilled": true}'::jsonb, 'cycle:' || c.id::text || ':opened', c.opened_at
  FROM agent_coin_cycles c
ON CONFLICT (idempotency_key) DO NOTHING;

-- deposit triggers and commission increments (running totals per cycle)
INSERT INTO agent_coin_cycle_events
  (cycle_id, agent_id, cycle_no, event_type, actor_type, increment_id, deposit_source, deposit_id,
   deposit_amount, rate, total_before, total_after, left_to_fill, status_before, status_after,
   metadata, idempotency_key, created_at)
SELECT r.cycle_id, r.agent_id, r.cycle_no, 'deposit_trigger', 'system', r.id, r.deposit_source, r.deposit_id,
       r.deposit_amount, r.rate, r.total_after - r.increment_amount, r.total_after - r.increment_amount,
       GREATEST(r.target - (r.total_after - r.increment_amount), 0), r.status, r.status,
       '{"backfilled": true}'::jsonb, 'inc:' || r.id::text || ':trigger', r.created_at
  FROM (SELECT i.*, c.cycle_no, c.target, c.status,
               SUM(i.increment_amount) OVER (PARTITION BY i.cycle_id ORDER BY i.id) AS total_after
          FROM agent_coin_increments i JOIN agent_coin_cycles c ON c.id = i.cycle_id) r
ON CONFLICT (idempotency_key) DO NOTHING;

INSERT INTO agent_coin_cycle_events
  (cycle_id, agent_id, cycle_no, event_type, actor_type, increment_id, deposit_source, deposit_id,
   deposit_amount, rate, increment_amount, total_before, total_after, left_to_fill, status_before, status_after,
   metadata, idempotency_key, created_at)
SELECT r.cycle_id, r.agent_id, r.cycle_no, 'commission_increment', 'system', r.id, r.deposit_source, r.deposit_id,
       r.deposit_amount, r.rate, r.increment_amount, r.total_after - r.increment_amount, r.total_after,
       GREATEST(r.target - r.total_after, 0), r.status, r.status,
       '{"backfilled": true}'::jsonb, 'inc:' || r.id::text || ':increment', r.created_at
  FROM (SELECT i.*, c.cycle_no, c.target, c.status,
               SUM(i.increment_amount) OVER (PARTITION BY i.cycle_id ORDER BY i.id) AS total_after
          FROM agent_coin_increments i JOIN agent_coin_cycles c ON c.id = i.cycle_id) r
ON CONFLICT (idempotency_key) DO NOTHING;

-- alerts raised
INSERT INTO agent_coin_cycle_events
  (cycle_id, agent_id, cycle_no, event_type, actor_type, total_before, total_after, left_to_fill,
   status_after, note, metadata, idempotency_key, created_at)
SELECT c.id, c.agent_id, c.cycle_no, 'alert_raised', 'system', t.total, t.total, GREATEST(c.target - t.total, 0),
       c.status, 'alert threshold ' || c.alert_threshold::text || ' reached', '{"backfilled": true}'::jsonb,
       'cycle:' || c.id::text || ':alert', COALESCE(c.alert_at, c.opened_at)
  FROM agent_coin_cycles c
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(i.increment_amount), 0) AS total
                        FROM agent_coin_increments i
                       WHERE i.cycle_id = c.id AND i.created_at <= COALESCE(c.alert_at, c.opened_at)) t
 WHERE c.alert_on
ON CONFLICT (idempotency_key) DO NOTHING;

-- locks
INSERT INTO agent_coin_cycle_events
  (cycle_id, agent_id, cycle_no, event_type, actor_type, total_before, total_after, left_to_fill,
   status_after, note, metadata, idempotency_key, created_at)
SELECT c.id, c.agent_id, c.cycle_no, 'cycle_locked', 'system', t.total, t.total, GREATEST(c.target - t.total, 0),
       'locked', 'target ' || c.target::text || ' reached; agent locked until settlement', '{"backfilled": true}'::jsonb,
       'cycle:' || c.id::text || ':locked', c.locked_at
  FROM agent_coin_cycles c
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(i.increment_amount), 0) AS total
                        FROM agent_coin_increments i
                       WHERE i.cycle_id = c.id AND i.created_at <= c.locked_at) t
 WHERE c.locked_at IS NOT NULL
ON CONFLICT (idempotency_key) DO NOTHING;

-- settlements
INSERT INTO agent_coin_cycle_events
  (cycle_id, agent_id, cycle_no, event_type, actor_type, actor_id, total_before, total_after, left_to_fill,
   status_after, note, metadata, idempotency_key, created_at)
SELECT c.id, c.agent_id, c.cycle_no, 'cycle_settled', COALESCE(u.role, 'system'), c.settled_by, t.total, t.total,
       GREATEST(c.target - t.total, 0), 'settled', c.settle_note,
       jsonb_build_object('backfilled', true, 'target', c.target, 'alert_threshold', c.alert_threshold,
                          'topup_ledger_id', c.topup_ledger_id, 'opened_at', c.opened_at),
       'cycle:' || c.id::text || ':settled', c.settled_at
  FROM agent_coin_cycles c
  LEFT JOIN users u ON u.id = c.settled_by
  CROSS JOIN LATERAL (SELECT COALESCE(SUM(i.increment_amount), 0) AS total
                        FROM agent_coin_increments i WHERE i.cycle_id = c.id) t
 WHERE c.settled_at IS NOT NULL
ON CONFLICT (idempotency_key) DO NOTHING;
