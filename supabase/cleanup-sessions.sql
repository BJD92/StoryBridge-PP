-- Cleans up adventures automatically. Run after ai.sql, join-codes.sql, finish-adventure.sql,
-- story-twists.sql and teamwork-challenges.sql. This script can be reapplied.
--
-- 1. When an adventure is ended by the Game Master, completed by the players, or ended for
--    inactivity, its story, choices, challenge, notes and join codes are erased straight away.
--    Illustration file names are queued so the Studio can delete the files from Storage.
-- 2. Adventures where the Game Master and every player have been inactive are ended
--    automatically (default 20 minutes).
-- 3. Deleting an adventure row also queues any remaining illustrations.

create table if not exists public.adventure_image_cleanup (
  session_id uuid primary key,
  parent_id uuid not null,
  paths text[] not null,
  queued_at timestamptz not null default now()
);

alter table public.adventure_image_cleanup enable row level security;
revoke all on public.adventure_image_cleanup from public, anon, authenticated;

alter table public.adventure_sessions add column if not exists host_seen_at timestamptz not null default now();

create index if not exists adventure_sessions_open_host_seen_idx
  on public.adventure_sessions (host_seen_at) where not ended;

create or replace function public.queue_adventure_images(p_session_id uuid, p_parent_id uuid, p_story jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_paths text[];
begin
  if p_story is null or jsonb_typeof(p_story -> 'chapters') is distinct from 'array' then
    return;
  end if;
  select coalesce(array_agg(c ->> 'image_path'), '{}'::text[]) into v_paths
    from jsonb_array_elements(p_story -> 'chapters') as c
    where jsonb_typeof(c) = 'object' and coalesce(c ->> 'image_path', '') <> '';
  if coalesce(array_length(v_paths, 1), 0) = 0 then
    return;
  end if;
  insert into public.adventure_image_cleanup (session_id, parent_id, paths)
    values (p_session_id, p_parent_id, v_paths)
    on conflict (session_id) do update
      set paths = array(select distinct unnest(public.adventure_image_cleanup.paths || excluded.paths));
end;
$$;

revoke all on function public.queue_adventure_images(uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public.scrub_finished_adventure()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public.queue_adventure_images(old.id, old.parent_id, old.generated_story);
  new.generated_story := null;
  new.challenge := null;
  new.discussion_notes := '{}'::jsonb;
  delete from public.adventure_challenge_answers where session_id = old.id;
  delete from public.adventure_challenge_jobs where session_id = old.id;
  delete from public.adventure_story_twists where session_id = old.id;
  delete from public.adventure_teamwork_clues where session_id = old.id;
  delete from public.adventure_join_codes
    where participant_id in (select p.id from public.adventure_participants as p where p.session_id = old.id);
  return new;
end;
$$;

drop trigger if exists scrub_finished_adventure on public.adventure_sessions;
create trigger scrub_finished_adventure
  before update on public.adventure_sessions
  for each row
  when (new.ended and (new.ended_by_parent or new.completed_by_players) and old.generated_story is not null)
  execute function public.scrub_finished_adventure();

create or replace function public.queue_deleted_adventure_images()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public.queue_adventure_images(old.id, old.parent_id, old.generated_story);
  return old;
end;
$$;

drop trigger if exists queue_deleted_adventure_images on public.adventure_sessions;
create trigger queue_deleted_adventure_images
  before delete on public.adventure_sessions
  for each row
  when (old.generated_story is not null)
  execute function public.queue_deleted_adventure_images();

-- Ends adventures where the Game Master and every player have been inactive.
create or replace function public.end_idle_adventures(p_idle interval default interval '20 minutes')
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_count integer;
begin
  if p_idle < interval '10 minutes' then
    raise exception 'The inactivity period must be at least 10 minutes';
  end if;
  update public.adventure_sessions as s
    set ended = true, ended_by_parent = true, paused = true,
        choice_override = false, timer_updated_at = null, updated_at = now()
    where not s.ended
      and s.host_seen_at < now() - p_idle
      and s.created_at < now() - p_idle
      and not exists (
        select 1 from public.adventure_participants as p
        where p.session_id = s.id and p.last_seen_at >= now() - p_idle
      );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.end_idle_adventures(interval) from public, anon, authenticated;

-- The Studio's heartbeat doubles as the clean-up clock, so no scheduler is required.
create or replace function public.parent_heartbeat(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null or p_session_id is null then
    raise exception 'Game Master authentication required';
  end if;
  update public.adventure_sessions
    set host_seen_at = clock_timestamp()
    where id = p_session_id and parent_id = auth.uid() and not ended
      and host_seen_at < clock_timestamp() - interval '5 seconds';
  if random() < 0.1 then
    perform public.end_idle_adventures();
    delete from public.adventure_sessions where ended and updated_at < now() - interval '1 hour';
  end if;
end;
$$;

revoke all on function public.parent_heartbeat(uuid) from public, anon, authenticated;
grant execute on function public.parent_heartbeat(uuid) to authenticated;

-- Used by the story-ai Edge Function (service role only).
create or replace function public.claim_adventure_images(p_parent_id uuid)
returns table (session_id uuid, paths text[])
language sql
security definer
set search_path = public, extensions
as $$
  select c.session_id, c.paths from public.adventure_image_cleanup as c
  where c.parent_id = p_parent_id
  order by c.queued_at
  limit 20;
$$;

create or replace function public.finish_adventure_images(p_parent_id uuid, p_session_ids uuid[])
returns void
language sql
security definer
set search_path = public, extensions
as $$
  delete from public.adventure_image_cleanup
  where parent_id = p_parent_id and session_id = any (p_session_ids);
$$;

revoke all on function public.claim_adventure_images(uuid) from public, anon, authenticated;
revoke all on function public.finish_adventure_images(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.claim_adventure_images(uuid) to service_role;
grant execute on function public.finish_adventure_images(uuid, uuid[]) to service_role;

-- Optional: also run the clean-up on a schedule (Dashboard -> Database -> Extensions -> pg_cron):
-- select cron.schedule('end-idle-adventures', '*/10 * * * *', $$select public.end_idle_adventures()$$);

-- Clear anything that is already finished or inactive:
update public.adventure_sessions set updated_at = updated_at
  where ended and (ended_by_parent or completed_by_players) and generated_story is not null;
select public.end_idle_adventures();
