-- Registers the arcade games Keno and Scratch. Safe to run more than once. Does not touch any earlier migration.
-- Settings are changed afterwards by the super admin (PUT /admin/games/:id), same as every other game.
--   keno / scratch : 85.00 RTP like the other games, bets 10 - 5000 like Limbo and Hi-Lo.
-- game_rounds needs no change: both games are single-turn rounds that use the existing status values (won / lost / push),
-- idempotency_key, round_proof and response_payload columns, exactly like Limbo and Rock Paper Scissors.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('keno',    85.00, false, 10.00, 5000.00),
  ('scratch', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
