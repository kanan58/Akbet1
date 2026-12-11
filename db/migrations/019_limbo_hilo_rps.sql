-- Registers the arcade games Limbo, Hi-Lo and Rock Paper Scissors. Safe to run more than once.
-- Settings are changed afterwards by the super admin (PUT /admin/games/:id), same as every other game.
--   limbo / hilo : 85.00 RTP like the other games.
--   rps          : 96.67 RTP, because a win pays 3 * RTP - 1 = 1.90x and a tie returns the stake (see arcade.ts).
-- game_rounds needs no change: Hi-Lo uses the existing one_open_round index (one open Hi-Lo round per player),
-- the existing status values (open / won / lost / push), idempotency_key, round_proof and response_payload columns.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('limbo', 85.00, false, 10.00, 5000.00),
  ('hilo',  85.00, false, 10.00, 5000.00),
  ('rps',   96.67, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
