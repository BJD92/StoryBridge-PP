-- Apply game-multiplayer.sql first and enable pg_cron. This separate job never changes Story Mode.
-- Reapplying schedules the named job with the same interval and command.
select cron.schedule(
  'storybridge-game-retention',
  '*/10 * * * *',
  $job$select public.purge_expired_games();$job$
);
