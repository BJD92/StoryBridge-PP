-- Removes finished adventures (story text, choices, notes, challenges, players) after a short grace period.
-- Ended adventures are kept for p_grace so players' screens can return to the code page first.
-- Illustrations live in Storage and are removed by the Studio at the end of a session
-- (or by scripts/purge-story-images.ps1); SQL cannot reliably delete the stored files.
-- This script can be reapplied.

create or replace function public.purge_ended_adventures(p_grace interval default interval '1 hour')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  if p_grace < interval '10 minutes' then
    raise exception 'The grace period must be at least 10 minutes';
  end if;
  delete from public.adventure_sessions
  where ended and updated_at < now() - p_grace;
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.purge_ended_adventures(interval) from public, anon, authenticated;

-- Run once now to clear finished adventures that already exist:
select public.purge_ended_adventures(interval '10 minutes');

-- Run it automatically every 15 minutes. This needs the pg_cron extension:
-- Dashboard -> Database -> Extensions -> enable "pg_cron", then run:
--
-- select cron.schedule('purge-ended-adventures', '*/15 * * * *', $$select public.purge_ended_adventures()$$);
--
-- To stop it later:
-- select cron.unschedule('purge-ended-adventures');
