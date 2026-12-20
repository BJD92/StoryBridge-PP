-- Content safety review: flagged content is kept (it is NOT erased with the adventure), reported to support,
-- and repeated flags suspend the Game Master. Run after ai.sql. Safe to run again.
--
-- Manual ban:    select public.ban_host_by_email('host@example.com', 'reason');
-- Unban:         delete from public.host_bans where user_id = '<host id from the email>';
-- Review:        select * from public.moderation_incidents order by created_at desc;
-- Automatic ban: after 3 flagged Game Master inputs (story concept, player names, twists).

create table if not exists public.moderation_incidents (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  host_id uuid not null,
  host_email text,
  session_id uuid,
  stage text not null,
  audience text,
  content text not null,
  categories jsonb not null default '[]'::jsonb,
  counts_toward_ban boolean not null default false,
  emailed_at timestamptz
);

create index if not exists moderation_incidents_host_idx on public.moderation_incidents (host_id, created_at desc);

create table if not exists public.host_bans (
  user_id uuid primary key,
  reason text,
  banned_by text not null default 'manual',
  banned_at timestamptz not null default now()
);

alter table public.moderation_incidents enable row level security;
alter table public.host_bans enable row level security;
revoke all on public.moderation_incidents from public, anon, authenticated;
revoke all on public.host_bans from public, anon, authenticated;
grant all on public.moderation_incidents, public.host_bans to service_role;

create or replace function public.record_moderation_incident(
  p_host_id uuid, p_host_email text, p_session_id uuid, p_stage text, p_audience text,
  p_content text, p_categories jsonb, p_counts boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_strikes integer;
  v_banned boolean := false;
begin
  insert into public.moderation_incidents
    (host_id, host_email, session_id, stage, audience, content, categories, counts_toward_ban)
  values (p_host_id, p_host_email, p_session_id, left(p_stage, 80), p_audience,
          left(p_content, 8000), coalesce(p_categories, '[]'::jsonb), coalesce(p_counts, false))
  returning id into v_id;
  select count(*) into v_strikes from public.moderation_incidents
    where host_id = p_host_id and counts_toward_ban;
  if coalesce(p_counts, false) and v_strikes >= 3 then
    insert into public.host_bans (user_id, reason, banned_by)
    values (p_host_id, 'Repeated flagged content', 'automatic')
    on conflict (user_id) do nothing;
    v_banned := true;
  end if;
  return jsonb_build_object('incident_id', v_id, 'strikes', v_strikes, 'banned', v_banned, 'host_email', p_host_email);
end;
$$;

create or replace function public.host_is_banned(p_host_id uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (select 1 from public.host_bans where user_id = p_host_id);
$$;

create or replace function public.mark_moderation_emailed(p_incident_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.moderation_incidents set emailed_at = now() where id = p_incident_id;
$$;

create or replace function public.ban_host_by_email(p_email text, p_reason text default 'Banned by support')
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_user uuid;
begin
  select id into v_user from auth.users where lower(email) = lower(p_email);
  if v_user is null then return 'No account found for that email'; end if;
  insert into public.host_bans (user_id, reason, banned_by) values (v_user, p_reason, 'manual')
  on conflict (user_id) do update set reason = excluded.reason;
  return 'Banned ' || v_user;
end;
$$;

revoke all on function public.record_moderation_incident(uuid, text, uuid, text, text, text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.host_is_banned(uuid) from public, anon, authenticated;
revoke all on function public.mark_moderation_emailed(uuid) from public, anon, authenticated;
revoke all on function public.ban_host_by_email(text, text) from public, anon, authenticated;
grant execute on function public.record_moderation_incident(uuid, text, uuid, text, text, text, jsonb, boolean) to service_role;
grant execute on function public.host_is_banned(uuid) to service_role;
grant execute on function public.mark_moderation_emailed(uuid) to service_role;
