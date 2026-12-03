-- Phase 2: break-even push status, idempotent game/sports bets, optional deposit slips,
-- immutable admin_audit_logs, and agent player assignment lookup index.

-- 1. Allow 'push' status on game_rounds for 1.00x break-even rounds
do $$
declare
  c_row record;
begin
  for c_row in
    select conname
    from pg_constraint
    where conrelid = 'game_rounds'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table game_rounds drop constraint if exists %I', c_row.conname);
  end loop;
end $$;

alter table game_rounds drop constraint if exists game_rounds_status_check;
alter table game_rounds
  add constraint game_rounds_status_check
  check (status in ('open', 'won', 'lost', 'push'));

-- 2. Client-generated idempotency keys and verification proof on game_rounds and sports_bets
alter table game_rounds add column if not exists idempotency_key text;
alter table game_rounds add column if not exists response_payload jsonb;
alter table game_rounds add column if not exists round_proof jsonb;
create unique index if not exists game_rounds_user_idem_uq
  on game_rounds (user_id, idempotency_key)
  where idempotency_key is not null;

alter table sports_bets add column if not exists idempotency_key text;
alter table sports_bets add column if not exists response_payload jsonb;
create unique index if not exists sports_bets_user_idem_uq
  on sports_bets (user_id, idempotency_key)
  where idempotency_key is not null;

-- 3. Make deposit slip upload optional while still deduplicating hashes when provided
alter table deposit_requests alter column slip_path drop not null;
alter table deposit_requests alter column slip_hash drop not null;
drop index if exists dep_unique_hash;
create unique index if not exists dep_unique_hash
  on deposit_requests (slip_hash)
  where status in ('pending', 'approved') and slip_hash is not null;

-- 4. Immutable staff audit trail (Agent / Sub-Admin / Super Admin)
create table if not exists admin_audit_logs (
  id bigserial primary key,
  actor_id uuid references users(id),
  actor_role text not null,
  action text not null,
  target_id text,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);

drop trigger if exists admin_audit_logs_no_update on admin_audit_logs;
create trigger admin_audit_logs_no_update
  before update or delete on admin_audit_logs
  for each row execute function block_ledger_change();

create index if not exists admin_audit_logs_created_idx
  on admin_audit_logs (created_at desc);
create index if not exists admin_audit_logs_actor_idx
  on admin_audit_logs (actor_id, created_at desc);

-- 5. Fast lookup of players assigned to an agent
create index if not exists users_agent_id_idx
  on users (agent_id)
  where agent_id is not null;
