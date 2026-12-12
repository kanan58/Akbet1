-- 017_agent_coin_cycles.sql  (idempotent; safe to re-run)
-- This migration was applied to the Neon database on 2026-12-10 but was never committed to the repository.
-- The file below is rebuilt from the live Neon schema, so a new database gets exactly the same tables.
-- Neon has it recorded in schema_migrations, so Neon skips this file.
--
-- How the agent 50,000-coin cycle works in the database:
--   * agent_coin_cycles      one row per agent per cycle. status goes open -> locked -> settled.
--                            target (50,000) and alert_threshold (40,000) are the two limits.
--                            alert_on + alert_at is the 40,000 warning flag with its time.
--                            status = 'locked' + locked_at is the 50,000 lock flag with its time.
--                            Only one open-or-locked cycle can exist per agent.
--   * agent_coin_increments  append-only list of the increments (deposit_amount x rate, e.g. 5%) that fill a cycle.
--                            One increment per deposit (unique deposit_source + deposit_id); only an OPEN cycle accepts one.
--   * agent_coin_cycle_summary  total_increment, left_to_fill (remaining toward the target) and overflow per cycle.

CREATE TABLE IF NOT EXISTS agent_coin_cycles (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        uuid NOT NULL REFERENCES users(id),
  cycle_no        integer NOT NULL CHECK (cycle_no > 0),
  target          numeric(14,2) NOT NULL CHECK (target > 0),
  alert_threshold numeric(14,2) NOT NULL CHECK (alert_threshold > 0),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','locked','settled')),
  alert_on        boolean NOT NULL DEFAULT false,
  alert_at        timestamptz,
  locked_at       timestamptz,
  settled_at      timestamptz,
  settled_by      uuid REFERENCES users(id),
  settle_note     text,
  topup_ledger_id bigint,
  opened_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, cycle_no),
  CHECK (alert_threshold < target),
  CHECK (status <> 'locked' OR locked_at IS NOT NULL),
  CHECK (status <> 'settled' OR settled_at IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_coin_cycles_one_active
  ON agent_coin_cycles (agent_id) WHERE status IN ('open','locked');

CREATE OR REPLACE FUNCTION guard_cycle_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'agent_coin_cycles rows cannot be deleted'; END IF;
  IF OLD.status = 'settled' AND NEW.status <> 'settled' THEN RAISE EXCEPTION 'a settled cycle cannot be reopened'; END IF;
  IF OLD.status = 'locked' AND NEW.status = 'open' THEN RAISE EXCEPTION 'a locked cycle can only be settled'; END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS agent_coin_cycles_guard ON agent_coin_cycles;
CREATE TRIGGER agent_coin_cycles_guard
  BEFORE DELETE OR UPDATE ON agent_coin_cycles
  FOR EACH ROW EXECUTE FUNCTION guard_cycle_change();

CREATE TABLE IF NOT EXISTS agent_coin_increments (
  id               bigserial PRIMARY KEY,
  cycle_id         uuid NOT NULL REFERENCES agent_coin_cycles(id),
  agent_id         uuid NOT NULL REFERENCES users(id),
  deposit_source   text NOT NULL CHECK (deposit_source IN ('deposit_requests','agent_deposits')),
  deposit_id       uuid NOT NULL,
  deposit_amount   numeric(14,2) NOT NULL CHECK (deposit_amount > 0),
  rate             numeric(6,4) NOT NULL CHECK (rate > 0 AND rate < 1),
  increment_amount numeric(14,2) NOT NULL CHECK (increment_amount >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (deposit_source, deposit_id)
);

CREATE INDEX IF NOT EXISTS agent_coin_increments_cycle_idx ON agent_coin_increments (cycle_id, id DESC);
CREATE INDEX IF NOT EXISTS agent_coin_increments_agent_idx ON agent_coin_increments (agent_id, created_at DESC);

CREATE OR REPLACE FUNCTION forbid_increment_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'agent_coin_increments is append-only'; END $$;

CREATE OR REPLACE FUNCTION guard_increment_cycle_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  SELECT status INTO s FROM agent_coin_cycles WHERE id = NEW.cycle_id;
  IF s IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'cycle % is not open (status=%)', NEW.cycle_id, s USING ERRCODE = 'P0423';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS agent_coin_increments_no_change ON agent_coin_increments;
CREATE TRIGGER agent_coin_increments_no_change
  BEFORE DELETE OR UPDATE ON agent_coin_increments
  FOR EACH ROW EXECUTE FUNCTION forbid_increment_mutation();

DROP TRIGGER IF EXISTS agent_coin_increments_cycle_open ON agent_coin_increments;
CREATE TRIGGER agent_coin_increments_cycle_open
  BEFORE INSERT ON agent_coin_increments
  FOR EACH ROW EXECUTE FUNCTION guard_increment_cycle_open();

CREATE OR REPLACE VIEW agent_coin_cycle_summary AS
SELECT c.id AS cycle_id,
       c.agent_id,
       c.cycle_no,
       c.status,
       c.alert_on,
       c.alert_at,
       c.locked_at,
       c.target,
       c.alert_threshold,
       COALESCE(i.total, 0::numeric) AS total_increment,
       GREATEST(c.target - COALESCE(i.total, 0::numeric), 0::numeric) AS left_to_fill,
       GREATEST(COALESCE(i.total, 0::numeric) - c.target, 0::numeric) AS overflow,
       COALESCE(i.n, 0) AS increment_count
FROM agent_coin_cycles c
LEFT JOIN LATERAL (
  SELECT sum(agent_coin_increments.increment_amount) AS total, count(*)::integer AS n
  FROM agent_coin_increments
  WHERE agent_coin_increments.cycle_id = c.id
) i ON true;

-- every existing agent starts cycle 1: 50,000 target, alert at 40,000
INSERT INTO agent_coin_cycles (agent_id, cycle_no, target, alert_threshold)
  SELECT id, 1, 50000, 40000 FROM users WHERE role = 'agent'
ON CONFLICT DO NOTHING;
