-- Registers the arcade games Keno and Scratch. Safe to run more than once.
-- Settings are changed afterwards by the super admin (PUT /admin/games/:id), same as every other game.
-- game_settings.game_id and game_rounds need no change: neither restricts game_id, and the existing
-- statuses (open / won / lost / push) cover one-shot games.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('keno',    85.00, false, 10.00, 5000.00),
  ('scratch', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
