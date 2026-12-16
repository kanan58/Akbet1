-- Registers the Road Cross game (lanes 1 - 20, risk levels easy / medium / hard / hardcore). Safe to run more than once.
-- rtp is the winner return percentage: 85.00 by default, changed afterwards by the super admin (PUT /admin/games/roadcross).
-- It is always between 50 and 100 (CHECK game_settings_rtp_check from migration 016). game_settings.game_id and game_rounds need
-- no change: neither restricts game_id, one_open_round already allows one open round per player and game, and the existing
-- statuses (open / won / lost / push) cover Road Cross.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('roadcross', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
