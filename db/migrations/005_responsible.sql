-- Responsible gambling: age confirmation, self-exclusion, deposit limits
create table player_limits (
  user_id uuid primary key references users(id),
  age_confirmed_at timestamptz,
  excluded_until timestamptz,
  daily_deposit_limit numeric(14,2),       -- null = no limit
  pending_deposit_limit numeric(14,2),     -- an increase waits 24h before it applies
  pending_effective_at timestamptz,
  updated_at timestamptz not null default now()
);
