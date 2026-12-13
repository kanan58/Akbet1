-- Registers the quick games Keno, Tower, Stairs and Scratch. Safe to run more than once.
-- Existing game_settings rows and earlier migrations are not touched. The super admin changes the settings afterwards
-- (PUT /admin/games/:id), same as every other game. All four start at 85.00 RTP like Limbo and Hi-Lo.
-- game_rounds needs no change: Tower and Stairs use the existing one_open_round index (one open round per player and game),
-- the status values (open / won / lost / push), idempotency_key, round_proof and response_payload columns.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('keno',    85.00, false, 10.00, 5000.00),
  ('tower',   85.00, false, 10.00, 5000.00),
  ('stairs',  85.00, false, 10.00, 5000.00),
  ('scratch', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
