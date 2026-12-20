-- Apply after session-lifecycle-upgrade.sql. Existing turns and saved games are preserved.
create or replace function public.game_start(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_turn integer;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  select * into v_game from public.game_sessions
    where id = p_session_id and parent_id = auth.uid() and not ended
      and saved_until is null and expires_at > clock_timestamp() and state->>'phase' = 'setup' for update;
  if not found then raise exception 'Prepare and review the game before starting'; end if;
  if exists(select 1 from public.game_generation_jobs where session_id = p_session_id and expires_at > clock_timestamp()) then
    raise exception 'Wait for game preparation to finish';
  end if;
  if jsonb_typeof(v_game.state->'theme') is distinct from 'object' or jsonb_array_length(v_game.cards) < 6
    or not exists(select 1 from public.game_assets where session_id = p_session_id) then
    raise exception 'Prepare and review the game before starting';
  end if;
  v_turn := floor(random() * jsonb_array_length(v_game.state->'players'))::integer;
  update public.game_sessions set state = state || jsonb_build_object(
    'phase', 'roll', 'turn', v_turn,
    'lastEvent', (state->'players'->v_turn->>'name') || ' was chosen to go first!'),
    revision = revision + 1 where id = p_session_id;
end;
$$;

create or replace function public.game_host_skip_turn(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_turn integer; v_count integer; v_name text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  select * into v_game from public.game_sessions
    where id = p_session_id and parent_id = auth.uid() and not ended
      and saved_until is null and expires_at > clock_timestamp() for update;
  if not found or v_game.state->>'phase' not in ('roll','challenge','card','offer') then
    raise exception 'Game turn is not available';
  end if;
  v_turn := (v_game.state->>'turn')::integer;
  v_count := jsonb_array_length(v_game.state->'players');
  v_name := v_game.state->'players'->v_turn->>'name';
  update public.game_sessions set state = (state - 'pendingCard' - 'cardRevealed') || jsonb_build_object(
    'turn', (v_turn + 1) % v_count, 'phase', 'roll', 'challenge', null,
    'turnReadyAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 3000,
    'boostUsed', false, 'lastEvent', 'The Game Master skipped ' || v_name || '''s turn.'),
    revision = revision + 1 where id = p_session_id;
end;
$$;

create or replace function public.game_save_close(p_session_id uuid, p_host_slot integer default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if p_host_slot is not null and p_host_slot <> 0 then raise exception 'Invalid host player'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:' || auth.uid()::text,0));
  perform 1 from public.game_players p join public.game_sessions s on s.id = p.session_id
    where s.id = p_session_id and s.parent_id = auth.uid() order by p.slot for update of p;
  perform 1 from public.game_sessions where id = p_session_id and parent_id = auth.uid()
    and not ended and saved_until is null and expires_at > clock_timestamp()
    and state->>'phase' in ('roll','challenge','card','offer') for update;
  if not found then raise exception 'Only an active, started game can be saved'; end if;
  if exists(select 1 from public.game_generation_jobs where session_id = p_session_id and expires_at > clock_timestamp()) then
    raise exception 'Wait for game preparation to finish before saving';
  end if;
  update public.game_sessions set saved_until = clock_timestamp() + interval '8 days',
    host_slot = coalesce(p_host_slot,host_slot), state = state - 'turnReadyAt', revision = revision + 1
    where id = p_session_id;
  delete from public.game_join_codes c using public.game_players p where c.player_id = p.id and p.session_id = p_session_id;
  update public.game_players set connection_hash = null, connection_expires_at = null, revoked_connection_hash = null
    where session_id = p_session_id;
end;
$$;

revoke all on function public.game_start(uuid), public.game_host_skip_turn(uuid),
  public.game_save_close(uuid,integer) from public, anon, authenticated;
grant execute on function public.game_start(uuid), public.game_host_skip_turn(uuid),
  public.game_save_close(uuid,integer) to authenticated;
