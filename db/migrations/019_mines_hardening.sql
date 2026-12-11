-- 019: Mines hardening. Safe to run more than once. Touches no other game's data.

-- 1. The abandoned-round sweep (expireStaleRounds) looks for open rounds by age; keep that lookup fast.
create index if not exists game_rounds_open_created_idx
  on game_rounds (created_at)
  where status = 'open';

-- 2. A finished Mines round can never change its money fields again (belt and braces next to the
--    unique ledger keys 'bet:<roundId>' / 'win:<roundId>' that already stop a double payout).
create or replace function mines_round_settle_once() returns trigger as $$
begin
  if old.game_id = 'mines' and old.status <> 'open' then
    if new.status     is distinct from old.status
    or new.payout     is distinct from old.payout
    or new.multiplier is distinct from old.multiplier
    or new.bet        is distinct from old.bet
    or new.user_id    is distinct from old.user_id
    or new.game_id    is distinct from old.game_id then
      raise exception 'settled mines round % cannot be changed', old.id;
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists game_rounds_mines_settle_once on game_rounds;
create trigger game_rounds_mines_settle_once
  before update on game_rounds
  for each row execute function mines_round_settle_once();

-- 3. Make sure the Mines game row exists (it is created in 002_games.sql; this only covers a database that lost it).
insert into game_settings (game_id) values ('mines') on conflict (game_id) do nothing;
