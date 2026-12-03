create table game_rounds (
  id uuid primary key,
  user_id uuid not null references users(id),
  game_id text not null,
  bet numeric(14,2) not null,
  payout numeric(14,2) not null default 0,
  multiplier numeric(12,2) not null default 0,
  status text not null check (status in ('open','won','lost')),
  state jsonb,            -- secret round data (mines, crash point). never sent to players while open
  result jsonb,
  rtp_used numeric(5,2) not null,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index on game_rounds (user_id, created_at desc);
-- one unfinished round per player per game (crash, mines)
create unique index one_open_round on game_rounds (user_id, game_id) where status = 'open';

insert into game_settings (game_id) values
  ('dice'), ('coinflip'), ('wheel'), ('plinko'), ('crash'), ('mines')
on conflict do nothing;
