-- Registers the Foxy Hot 20 slot (5 reels x 3 rows, 20 paylines, fox Wild). Safe to run more than once.
-- rtp is the winner return percentage: 85.00 by default, changed afterwards by the super admin (PUT /admin/games/foxy-hot-20).
-- It is always between 50 and 100 (CHECK game_settings_rtp_check from migration 016). game_settings.game_id and game_rounds need
-- no change: neither restricts game_id and the existing statuses (won / lost / push) cover every spin.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet)
values ('foxy-hot-20', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
