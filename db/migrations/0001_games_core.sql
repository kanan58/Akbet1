-- Additive only. user_id is TEXT until the users table type is confirmed; add FK after audit.
CREATE TABLE IF NOT EXISTS game_seeds (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  server_seed TEXT NOT NULL,
  server_seed_hash TEXT NOT NULL,
  client_seed TEXT NOT NULL,
  nonce INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revealed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS game_seeds_one_active ON game_seeds (user_id) WHERE active;

CREATE TABLE IF NOT EXISTS game_rounds (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  game TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled','void')),
  stake BIGINT NOT NULL CHECK (stake > 0),
  payout BIGINT NOT NULL DEFAULT 0 CHECK (payout >= 0),
  state JSONB NOT NULL DEFAULT '{}',
  seed_id BIGINT NOT NULL REFERENCES game_seeds(id),
  nonce INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS game_rounds_user_open ON game_rounds (user_id) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS game_audit_log (
  id BIGSERIAL PRIMARY KEY,
  round_id BIGINT REFERENCES game_rounds(id),
  user_id TEXT NOT NULL,
  event TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
