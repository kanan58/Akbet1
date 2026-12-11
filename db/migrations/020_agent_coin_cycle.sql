-- 020_agent_coin_cycle.sql  (additive and idempotent; safe to re-run)
-- Part 1 of the agent 50,000-coin cycle: DATABASE STATE ONLY.
-- No existing table, column, row or constraint is changed. No application code depends on this yet.
--
-- One row per agent holds the agent's CURRENT cycle:
--   * how many coins have counted toward the 50,000 target and how many remain
--   * the 5% commission / increment earned in this cycle and over the agent's lifetime
--   * the 40,000-coin warning flag + timestamp
--   * the 50,000-coin lock flag + timestamp
-- What adds coins to a cycle, and how a cycle is reset, is decided by the application code in the next part.
-- Coin amounts are whole coins (bigint), the same unit as agent_wallets.balance and coin_ledger.amount.
-- Note: scripts/migrate.mjs already runs each file inside one transaction, so this file has no BEGIN/COMMIT.

CREATE TABLE IF NOT EXISTS agent_coin_cycles (
  agent_id                  uuid PRIMARY KEY REFERENCES users(id),

  -- which cycle the agent is in; goes up by 1 each time a locked cycle is reset
  cycle_no                  integer     NOT NULL DEFAULT 1,
  cycle_started_at          timestamptz NOT NULL DEFAULT now(),

  -- cycle rules (stored per agent so super admin can change them later without a new migration)
  target_coins              bigint      NOT NULL DEFAULT 50000,
  warning_at_coins          bigint      NOT NULL DEFAULT 40000,
  commission_rate_bps       integer     NOT NULL DEFAULT 500,      -- 500 basis points = 5%

  -- progress toward the target
  cycle_total_coins         bigint      NOT NULL DEFAULT 0,
  remaining_coins           bigint      GENERATED ALWAYS AS (GREATEST(target_coins - cycle_total_coins, 0)) STORED,

  -- 5% commission / increment totals
  cycle_commission_coins    bigint      NOT NULL DEFAULT 0,
  lifetime_commission_coins bigint      NOT NULL DEFAULT 0,

  -- 40,000-coin warning / alert
  warning_flag              boolean     NOT NULL DEFAULT false,
  warning_flagged_at        timestamptz,

  -- 50,000-coin lock
  lock_flag                 boolean     NOT NULL DEFAULT false,
  locked_at                 timestamptz,

  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT agent_coin_cycles_cycle_no_chk       CHECK (cycle_no >= 1),
  CONSTRAINT agent_coin_cycles_target_chk         CHECK (target_coins > 0),
  CONSTRAINT agent_coin_cycles_warning_at_chk     CHECK (warning_at_coins > 0 AND warning_at_coins <= target_coins),
  CONSTRAINT agent_coin_cycles_rate_chk           CHECK (commission_rate_bps BETWEEN 0 AND 10000),
  CONSTRAINT agent_coin_cycles_total_chk          CHECK (cycle_total_coins >= 0),
  CONSTRAINT agent_coin_cycles_cycle_comm_chk     CHECK (cycle_commission_coins >= 0),
  CONSTRAINT agent_coin_cycles_lifetime_comm_chk  CHECK (lifetime_commission_coins >= cycle_commission_coins),
  -- a flag and its timestamp always go together
  CONSTRAINT agent_coin_cycles_warning_pair_chk   CHECK (warning_flag = (warning_flagged_at IS NOT NULL)),
  CONSTRAINT agent_coin_cycles_lock_pair_chk      CHECK (lock_flag = (locked_at IS NOT NULL))
);

-- admin screens: "which agents are warned / locked"
CREATE INDEX IF NOT EXISTS agent_coin_cycles_locked_idx
  ON agent_coin_cycles (locked_at DESC) WHERE lock_flag;
CREATE INDEX IF NOT EXISTS agent_coin_cycles_warned_idx
  ON agent_coin_cycles (warning_flagged_at DESC) WHERE warning_flag AND NOT lock_flag;

-- keep updated_at honest on every change
CREATE OR REPLACE FUNCTION agent_coin_cycles_touch() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS agent_coin_cycles_touch_trg ON agent_coin_cycles;
CREATE TRIGGER agent_coin_cycles_touch_trg
  BEFORE UPDATE ON agent_coin_cycles
  FOR EACH ROW EXECUTE FUNCTION agent_coin_cycles_touch();

-- every agent always has a cycle row: created automatically when a user is added as, or changed to, an agent
CREATE OR REPLACE FUNCTION agent_coin_cycles_autocreate() RETURNS trigger AS $$
BEGIN
  INSERT INTO agent_coin_cycles (agent_id) VALUES (NEW.id) ON CONFLICT (agent_id) DO NOTHING;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_agent_coin_cycle_trg ON users;
CREATE TRIGGER users_agent_coin_cycle_trg
  AFTER INSERT OR UPDATE OF role ON users
  FOR EACH ROW WHEN (NEW.role = 'agent')
  EXECUTE FUNCTION agent_coin_cycles_autocreate();

-- backfill: every existing agent starts a fresh cycle 1 at zero
INSERT INTO agent_coin_cycles (agent_id)
  SELECT id FROM users WHERE role = 'agent'
ON CONFLICT (agent_id) DO NOTHING;

-- Rollback, if ever needed (nothing else depends on these yet):
--   DROP TRIGGER IF EXISTS users_agent_coin_cycle_trg ON users;
--   DROP FUNCTION IF EXISTS agent_coin_cycles_autocreate();
--   DROP TABLE IF EXISTS agent_coin_cycles;   -- also drops its updated_at trigger
--   DROP FUNCTION IF EXISTS agent_coin_cycles_touch();
--   DELETE FROM schema_migrations WHERE name = '020_agent_coin_cycle.sql';
