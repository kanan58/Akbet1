create extension if not exists pgcrypto;

create table users (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text unique,
  phone text unique not null,
  full_name text,
  role text not null check (role in ('super_admin','sub_admin','agent','customer')),
  agent_id uuid references users(id),
  status text not null default 'active' check (status in ('active','frozen','closed')),
  created_at timestamptz not null default now()
);

create table wallets (
  user_id uuid primary key references users(id),
  balance numeric(14,2) not null default 0 check (balance >= 0)
);

-- append-only money log. from_user null = coins issued by the house
create table ledger (
  id bigserial primary key,
  from_user uuid references users(id),
  to_user uuid references users(id),
  amount numeric(14,2) not null check (amount > 0),
  type text not null check (type in ('issue','deposit','withdraw','bet','win','refund')),
  ref_id uuid,
  note text,
  idempotency_key text unique,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now()
);

create function block_ledger_change() returns trigger as $$
begin raise exception 'ledger is append-only'; end;
$$ language plpgsql;
create trigger ledger_no_update before update or delete on ledger
  for each row execute function block_ledger_change();

-- per-game settings, changed only by super admin (logged)
create table game_settings (
  game_id text primary key,
  rtp numeric(5,2) not null default 85.00 check (rtp between 50 and 99),
  show_rtp boolean not null default false,
  min_bet numeric(10,2) not null default 10,
  max_bet numeric(10,2) not null default 5000,
  updated_by uuid references users(id),
  reason text,
  updated_at timestamptz not null default now()
);

-- house risk controls
create table risk_limits (
  key text primary key,
  value numeric(14,2) not null,
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);
insert into risk_limits(key, value) values
  ('max_bet', 5000),
  ('max_payout_per_bet', 100000),
  ('match_liability_cap', 500000),
  ('max_issue_per_tx', 1000000),
  ('daily_withdraw_limit', 50000);

create table audit_log (
  id bigserial primary key,
  actor uuid references users(id),
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);
create index on ledger (to_user, created_at desc);
create index on ledger (from_user, created_at desc);
