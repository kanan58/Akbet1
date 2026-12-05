-- 010_admin_agent_coin_system.sql  (idempotent; safe to re-run)
-- ASSUMPTION: users.id is UUID. If yours is BIGINT/TEXT, change every "uuid" user reference below.
BEGIN;

-- ---------- users: role + identity ----------
ALTER TABLE users ADD COLUMN IF NOT EXISTS email        text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS firebase_uid text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS role         text NOT NULL DEFAULT 'customer';
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled     boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  -- phone must be nullable (email sign-up has no phone) -> common cause of /wallet 500s
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='users' AND column_name='phone') THEN
    ALTER TABLE users ALTER COLUMN phone DROP NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_role_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('customer','agent','sub_admin','super_admin'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq ON users (LOWER(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS users_firebase_uid_uq ON users (firebase_uid) WHERE firebase_uid IS NOT NULL;

-- ---------- customer wallets: one row per user, never negative ----------
CREATE TABLE IF NOT EXISTS wallets (
  user_id    uuid PRIMARY KEY REFERENCES users(id),
  balance    bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS wallets_user_id_uq ON wallets (user_id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='wallets_balance_nonneg') THEN
    ALTER TABLE wallets ADD CONSTRAINT wallets_balance_nonneg CHECK (balance >= 0);
  END IF;
END $$;

-- ---------- staff slots: DB-enforced 5 sub-admins / 15 agents ----------
CREATE TABLE IF NOT EXISTS staff_slots (
  role       text NOT NULL CHECK (role IN ('sub_admin','agent')),
  slot       int  NOT NULL,
  user_id    uuid UNIQUE REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role, slot),
  CHECK ((role='sub_admin' AND slot BETWEEN 1 AND 5) OR (role='agent' AND slot BETWEEN 1 AND 15))
);
INSERT INTO staff_slots(role, slot)
  SELECT 'sub_admin', g FROM generate_series(1,5) g ON CONFLICT DO NOTHING;
INSERT INTO staff_slots(role, slot)
  SELECT 'agent', g FROM generate_series(1,15) g ON CONFLICT DO NOTHING;

-- ---------- agent coin float ----------
CREATE TABLE IF NOT EXISTS agent_wallets (
  agent_id   uuid PRIMARY KEY REFERENCES users(id),
  balance    bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- agent -> super admin coin requests ----------
CREATE TABLE IF NOT EXISTS coin_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id        uuid NOT NULL REFERENCES users(id),
  amount          bigint NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  note            text,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  idempotency_key text NOT NULL,
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS coin_requests_status_idx ON coin_requests (status, created_at DESC);

-- ---------- customer deposit / withdrawal requests handled by agents ----------
CREATE TABLE IF NOT EXISTS agent_deposits (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES users(id),
  agent_id        uuid NOT NULL REFERENCES users(id),
  amount          bigint NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  method          text NOT NULL,              -- telebirr, cbe, awash, siinqee, dashen...
  reference       text,                       -- payment slip / transaction ref
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  idempotency_key text NOT NULL,
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);
-- the same payment reference can never be used twice (race-proof duplicate-slip check)
CREATE UNIQUE INDEX IF NOT EXISTS agent_deposits_ref_uq
  ON agent_deposits (LOWER(method), LOWER(reference)) WHERE reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_deposits_agent_idx ON agent_deposits (agent_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_withdrawals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     uuid NOT NULL REFERENCES users(id),
  agent_id        uuid NOT NULL REFERENCES users(id),
  amount          bigint NOT NULL CHECK (amount > 0 AND amount <= 100000000),
  method          text NOT NULL,
  payout_account  text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','rejected')),
  idempotency_key text NOT NULL,
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS agent_withdrawals_agent_idx ON agent_withdrawals (agent_id, status, created_at DESC);

-- ---------- append-only coin ledger ----------
CREATE TABLE IF NOT EXISTS coin_ledger (
  id              bigserial PRIMARY KEY,
  kind            text NOT NULL,              -- agent_topup | deposit | withdrawal_hold | withdrawal_payout | withdrawal_refund
  from_account    text NOT NULL,              -- 'treasury' | 'agent:<uuid>' | 'customer:<uuid>'
  to_account      text NOT NULL,
  amount          bigint NOT NULL CHECK (amount > 0),
  ref_type        text,
  ref_id          uuid,
  actor_id        uuid REFERENCES users(id),
  idempotency_key text NOT NULL UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION forbid_ledger_mutation() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'coin_ledger is append-only'; END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS coin_ledger_no_update ON coin_ledger;
CREATE TRIGGER coin_ledger_no_update BEFORE UPDATE OR DELETE ON coin_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- ---------- audit log + crash log ----------
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id         bigserial PRIMARY KEY,
  actor_id   uuid REFERENCES users(id),
  action     text NOT NULL,
  target     text,
  detail     jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS api_error_log (
  id         bigserial PRIMARY KEY,
  method     text, path text, status int, message text, latency_ms int,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS api_error_log_time_idx ON api_error_log (created_at DESC);

-- backfill: every existing user gets a wallet row
INSERT INTO wallets(user_id) SELECT id FROM users ON CONFLICT DO NOTHING;

COMMIT;
