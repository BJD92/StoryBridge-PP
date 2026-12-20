create table if not exists public.adventure_player_finishes (
  participant_id uuid primary key references public.adventure_participants (id) on delete cascade,
  finished_at timestamptz not null default now()
);

alter table public.adventure_player_finishes enable row level security;
revoke all on public.adventure_player_finishes from public, anon, authenticated;

create or replace function public.reset_adventure_player_finishes()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if new.chapter = 0 then
    delete from public.adventure_player_finishes as f
      using public.adventure_participants as p
      where f.participant_id = p.id and p.session_id = new.id;
    new.completed_by_players := false;
  end if;
  return new;
end;
$$;

revoke all on function public.reset_adventure_player_finishes() from public, anon, authenticated;
drop trigger if exists reset_adventure_player_finishes on public.adventure_sessions;
create trigger reset_adventure_player_finishes
  before update of generated_story on public.adventure_sessions
  for each row execute function public.reset_adventure_player_finishes();

create or replace function public.child_finish_adventure(
  p_token text, p_connection text, p_confirm boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_participant_id uuid;
  v_session_id uuid;
  v_session public.adventure_sessions%rowtype;
  v_finished_count integer;
  v_player_finished boolean;
  v_now timestamptz;
  v_remaining bigint;
begin
  if p_confirm is null then raise exception 'Invalid finish request'; end if;
  v_participant_id := public.lock_player_connection(p_token, p_connection, false);
  select p.session_id into v_session_id
    from public.adventure_participants as p where p.id = v_participant_id;
  select * into v_session
    from public.adventure_sessions as s where s.id = v_session_id for update;
  if not found then raise exception 'Story link not found'; end if;
  if not v_session.started or v_session.chapter <> v_session.chapter_count - 1 then
    raise exception 'Finish is available in the final chapter';
  end if;
  if p_confirm and not v_session.discussion_complete then
    raise exception 'Wait for the Game Master to finish the discussion';
  end if;
  if v_session.ended_by_parent then raise exception 'Adventure ended by Game Master'; end if;

  if p_confirm and not v_session.completed_by_players then
    insert into public.adventure_player_finishes (participant_id)
      values (v_participant_id) on conflict (participant_id) do nothing;
  end if;

  select count(*) into v_finished_count
    from public.adventure_player_finishes as f
    join public.adventure_participants as p on p.id = f.participant_id
    where p.session_id = v_session.id;
  select exists (select 1 from public.adventure_player_finishes where participant_id = v_participant_id)
    into v_player_finished;

  if p_confirm and not v_session.completed_by_players
     and v_finished_count = v_session.participant_count then
    v_now := clock_timestamp();
    v_remaining := v_session.remaining_seconds;
    if v_session.started and not v_session.paused and v_session.timer_updated_at is not null then
      v_remaining := greatest(0, v_remaining - greatest(0, floor(extract(epoch from
        (v_now - v_session.timer_updated_at)))::bigint));
    end if;
    update public.adventure_sessions
      set ended = true, completed_by_players = true, paused = true,
          remaining_seconds = v_remaining, timer_updated_at = null,
          choice_override = false, updated_at = now()
      where id = v_session.id returning * into v_session;
  end if;
  return jsonb_build_object(
    'player_finished', v_player_finished,
    'finished_count', v_finished_count,
    'participant_count', v_session.participant_count,
    'completed_by_players', v_session.completed_by_players
  );
end;
$$;

revoke all on function public.child_finish_adventure(text, text, boolean) from public, anon, authenticated;
grant execute on function public.child_finish_adventure(text, text, boolean) to anon, authenticated;
