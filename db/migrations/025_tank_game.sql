-- Registers the Tank game (stages 1 - 15). Safe to run more than once.
-- rtp is the winner return percentage: 85.00 by default, changed afterwards by the super admin
-- (PUT /admin/games/tank/payout, or PUT /admin/games/tank). It is always between 50 and 100: the CHECK game_settings_rtp_check
-- from migration 016 refuses anything else, and the API rejects it with 400 before it reaches the database.
-- game_settings.game_id and game_rounds need no change: neither restricts game_id, one_open_round already allows one open
-- round per player and game, and the existing statuses (open / won / lost / push) cover Tank.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('tank', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
