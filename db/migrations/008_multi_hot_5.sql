-- Register Multi Hot 5 slot game settings idempotently
insert into game_settings (game_id, rtp, show_rtp, min_bet, max_bet)
values ('multi-hot-5', 85.00, false, 10.00, 5000.00)
on conflict (game_id) do nothing;
