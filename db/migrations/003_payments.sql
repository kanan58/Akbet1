-- where agents receive money (shown to customers)
create table agent_methods (
  id bigserial primary key,
  agent_id uuid not null references users(id),
  kind text not null,              -- Telebirr, CBE, Awash ...
  account_name text not null,
  account_number text not null,
  active boolean not null default true
);

create table deposit_requests (
  id uuid primary key,
  customer_id uuid not null references users(id),
  agent_id uuid not null references users(id),
  amount numeric(14,2) not null check (amount > 0),
  method text not null,
  reference text not null,         -- bank / telebirr transaction number, uppercase
  slip_path text not null,
  slip_hash text not null,         -- sha256 of the slip image
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_reason text,
  decided_by uuid references users(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
-- the same slip image or transaction number can't be live twice
create unique index dep_unique_hash on deposit_requests (slip_hash) where status in ('pending','approved');
create unique index dep_unique_ref on deposit_requests (reference) where status in ('pending','approved');
create index on deposit_requests (agent_id, status, created_at);

create table withdraw_requests (
  id uuid primary key,
  customer_id uuid not null references users(id),
  agent_id uuid not null references users(id),
  amount numeric(14,2) not null check (amount > 0),
  method text not null,
  account_number text not null,
  status text not null default 'pending' check (status in ('pending','paid','rejected','cancelled')),
  reject_reason text,
  payout_ref text,
  decided_by uuid references users(id),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index on withdraw_requests (agent_id, status, created_at);

create table fraud_alerts (
  id bigserial primary key,
  type text not null,
  user_id uuid references users(id),
  details jsonb,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

insert into risk_limits(key, value) values
  ('min_deposit', 50), ('max_deposit', 100000),
  ('min_withdraw', 100),
  ('withdraw_turnover_x', 1)   -- must bet at least 1x of total deposits before withdrawing (0 = off)
on conflict do nothing;
