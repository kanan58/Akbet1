create table sports_events (
  id text primary key,                       -- id from the odds provider
  sport_key text not null,
  league text not null,
  home text not null,
  away text not null,
  commence_time timestamptz not null,
  status text not null default 'upcoming' check (status in ('upcoming','finished','void')),
  home_score int,
  away_score int,
  suspended boolean not null default false,
  updated_at timestamptz not null default now()
);
create index on sports_events (status, commence_time);

-- market probabilities (margin removed). Customer odds are calculated from these
-- with the CURRENT house margin, so a margin change applies immediately.
create table sports_odds (
  event_id text not null references sports_events(id) on delete cascade,
  market text not null check (market in ('h2h','dc','totals')),
  line numeric(4,1) not null default 0,
  selection text not null,                   -- h2h: home/draw/away  dc: 1x/12/x2  totals: over/under
  fair_prob numeric(8,6) not null,
  updated_at timestamptz not null default now(),
  primary key (event_id, market, line, selection)
);

create table sports_bets (
  id uuid primary key,
  user_id uuid not null references users(id),
  stake numeric(14,2) not null,
  total_odds numeric(12,2) not null,
  potential_payout numeric(14,2) not null,
  payout numeric(14,2) not null default 0,
  status text not null default 'open' check (status in ('open','won','lost','void')),
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index on sports_bets (user_id, created_at desc);
create index on sports_bets (status);

create table sports_legs (
  id bigserial primary key,
  bet_id uuid not null references sports_bets(id),
  event_id text not null references sports_events(id),
  market text not null,
  line numeric(4,1) not null default 0,
  selection text not null,
  odds numeric(8,2) not null,                -- locked when the bet was placed
  label text not null,
  status text not null default 'open' check (status in ('open','won','lost','void'))
);
create index on sports_legs (event_id, status);
create index on sports_legs (bet_id);

insert into risk_limits(key, value) values
  ('sports_margin', 7),        -- house margin in percent
  ('sports_min_stake', 10),
  ('sports_max_legs', 10)
on conflict do nothing;
