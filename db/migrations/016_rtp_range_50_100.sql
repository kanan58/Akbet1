-- Super admin may set any game RTP from 50 to 100 (was 50 to 99).
-- Safe to run more than once.
alter table game_settings drop constraint if exists game_settings_rtp_check;
alter table game_settings add constraint game_settings_rtp_check check (rtp >= 50 and rtp <= 100);
