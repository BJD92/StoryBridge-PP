create table if not exists public.adventure_narration_limits (
  session_id uuid not null references public.adventure_sessions (id) on delete cascade,
  participant_slot integer not null check (participant_slot between 0 and 19),
  window_started_at timestamptz not null,
  request_count integer not null check (request_count between 1 and 20),
  last_request_at timestamptz not null,
  primary key (session_id, participant_slot)
);

alter table public.adventure_narration_limits enable row level security;
revoke all on public.adventure_narration_limits from public, anon, authenticated;
grant select, insert, update on public.adventure_narration_limits to service_role;

create or replace function public.claim_player_narration(p_token text, p_connection text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_player_id uuid;
  v_session_id uuid;
  v_slot integer;
  v_started boolean;
  v_ended boolean;
  v_now timestamptz := clock_timestamp();
begin
  v_player_id := public.lock_player_connection(p_token, p_connection, false);
  select p.session_id, p.slot, s.started, s.ended
    into v_session_id, v_slot, v_started, v_ended
    from public.adventure_participants as p
    join public.adventure_sessions as s on s.id = p.session_id
    where p.id = v_player_id;
  if not found or not v_started or v_ended then
    raise exception 'Adventure is not available for narration';
  end if;

  insert into public.adventure_narration_limits
    (session_id, participant_slot, window_started_at, request_count, last_request_at)
    values (v_session_id, v_slot, v_now, 1, v_now)
  on conflict (session_id, participant_slot) do update
    set window_started_at = case
          when public.adventure_narration_limits.window_started_at <= v_now - interval '1 hour' then v_now
          else public.adventure_narration_limits.window_started_at
        end,
        request_count = case
          when public.adventure_narration_limits.window_started_at <= v_now - interval '1 hour' then 1
          else public.adventure_narration_limits.request_count + 1
        end,
        last_request_at = v_now
    where public.adventure_narration_limits.window_started_at <= v_now - interval '1 hour'
       or (public.adventure_narration_limits.request_count < 20
           and public.adventure_narration_limits.last_request_at <= v_now - interval '3 seconds');
  if not found then
    raise exception 'Narration rate limit reached';
  end if;
end;
$$;

revoke all on function public.claim_player_narration(text, text) from public, anon, authenticated;
grant execute on function public.claim_player_narration(text, text) to service_role;
