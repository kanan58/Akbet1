-- 026_vip_levels.sql
-- 30-level VIP deposit & loyalty engine. Safe to run more than once.
--
-- Level rules (the numbers live in services/api/src/vip/levels.ts and are locked by sim/vip-test.ts):
--   a level unlocks when cumulative CONFIRMED deposits >= level minimum AND cumulative wagered turnover >= level minimum.
--   each level's bonus is paid ONCE per (user, level) into the bonus balance, with a 3x wagering rollover before it can be withdrawn.
--
-- 1. ledger gets a 'bonus' type. Bonus rows are not 'deposit' rows, so they never count toward deposits or turnover.
do $$
declare
  c_row record;
begin
  for c_row in
    select conname
    from pg_constraint
    where conrelid = 'ledger'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%type%'
      and pg_get_constraintdef(oid) ilike '%deposit%'
  loop
    execute format('alter table ledger drop constraint if exists %I', c_row.conname);
  end loop;
end $$;
alter table ledger drop constraint if exists ledger_type_check;
alter table ledger
  add constraint ledger_type_check
  check (type in ('issue', 'deposit', 'withdraw', 'bet', 'win', 'refund', 'bonus'));

-- 2. One row per (user, level) bonus that was paid. The primary key IS the idempotency guard: a level can never be paid twice.
--    The table is append-only (same trigger as the ledger), so a paid bonus can never be edited or removed.
create table if not exists vip_level_claims (
  user_id                uuid          not null references users(id),
  level                  smallint      not null check (level between 1 and 30),
  bonus_etb              numeric(14,2) not null check (bonus_etb > 0),
  wagering_required_etb  numeric(14,2) not null check (wagering_required_etb >= 0),
  deposit_snapshot_etb   numeric(14,2) not null,
  turnover_snapshot_etb  numeric(14,2) not null,
  created_at             timestamptz   not null default now(),
  primary key (user_id, level)
);
create index if not exists vip_level_claims_level_idx on vip_level_claims (level);

drop trigger if exists vip_level_claims_no_update on vip_level_claims;
create trigger vip_level_claims_no_update
  before update or delete on vip_level_claims
  for each row execute function block_ledger_change();

-- 3. Super Admin switch for the promotion (1 = on, 0 = off). When off, levels still show progress but no bonus is paid;
--    bonuses that were skipped while it was off are paid the next time the player's VIP page is read after it is turned back on.
insert into risk_limits (key, value) values ('vip_promo_enabled', 1)
on conflict (key) do nothing;

-- 4. The VIP totals read the player's own deposit and bet rows; these partial indexes keep that cheap.
create index if not exists ledger_vip_deposit_idx on ledger (to_user) where type = 'deposit';
create index if not exists ledger_vip_bet_idx on ledger (from_user) where type = 'bet';
