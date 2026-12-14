-- Registers House-Banked Poker: Three Card Poker and Pai Gow Poker. Safe to run more than once.
-- Settings are changed afterwards by the super admin (PUT /admin/games/:id), same as every other game.
-- The default RTP is the standard casino table (house edge = 100 - rtp):
--   three_card_poker 97.99 : even money, ante bonus 5/4/1, optimal play (3.37% of the ante, 2.01% of all money wagered).
--   pai_gow_poker    97.33 : 5% commission, dealer wins copies, player sets the house way.
-- Changing rtp only changes what a win pays. It never changes the shuffle or the deal.
-- game_rounds and ledger need no change: the existing statuses, one_open_round index, idempotency_key, round_proof
-- and response_payload cover a deal-then-decide hand, and the Play bet is a second 'bet' ledger row with its own key.
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet) values
  ('three_card_poker', 97.99, false, 10.00, 5000.00),
  ('pai_gow_poker',    97.33, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
