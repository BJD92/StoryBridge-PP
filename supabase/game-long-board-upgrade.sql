-- Apply after game-single-active-upgrade.sql. Existing games retain their original rules.
create or replace function public.game_create_long_configured(
  p_board_size integer, p_players jsonb, p_card_stones integer[], p_challenge_stones integer[],
  p_session_id uuid, p_audience text, p_difficulty text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_id uuid;
  v_entry jsonb;
  v_index integer := 0;
  v_players jsonb := '[]'::jsonb;
  v_name text;
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then
    raise exception 'Game Master access unavailable';
  end if;
  if p_session_id is null or p_board_size is null or p_board_size not in (100, 150, 200)
     or p_audience is null or p_audience not in ('children', 'adult')
     or p_difficulty is null or p_difficulty not in ('easy', 'medium', 'hard')
     or jsonb_typeof(p_players) is distinct from 'array'
     or p_card_stones is null or p_challenge_stones is null
     or array_ndims(p_card_stones) is distinct from 1 or array_ndims(p_challenge_stones) is distinct from 1
     or cardinality(p_card_stones) < 6 or cardinality(p_challenge_stones) < 6
     or cardinality(p_card_stones) + cardinality(p_challenge_stones) >= p_board_size then
    raise exception 'Invalid game setup';
  end if;
  if jsonb_array_length(p_players) not between 2 and 10
     or exists (select 1 from unnest(p_card_stones || p_challenge_stones) as s
                where s is null or s < 1 or s >= p_board_size)
     or cardinality(p_card_stones || p_challenge_stones) <>
        (select count(distinct s) from unnest(p_card_stones || p_challenge_stones) as s) then
    raise exception 'Invalid player or special stones';
  end if;
  for v_entry in select value from jsonb_array_elements(p_players) loop
    v_name := btrim(v_entry->>'name');
    if jsonb_typeof(v_entry) is distinct from 'object' or v_name is null
       or char_length(v_name) not between 1 and 32
       or coalesce(v_entry->>'token_hash', '') !~ '^[a-f0-9]{64}$'
       or (p_audience = 'children' and coalesce(v_entry->>'appearance', '') not in ('girl', 'boy'))
       or (p_audience = 'adult' and coalesce(v_entry->>'appearance', '') not in ('woman', 'man')) then
      raise exception 'Invalid player';
    end if;
    v_players := v_players || jsonb_build_array(jsonb_build_object(
      'name', v_name, 'appearance', v_entry->>'appearance', 'position', 0, 'points', 0));
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:' || auth.uid()::text, 0));
  for v_old_id in select id from public.game_sessions where parent_id = auth.uid() and not ended order by id loop
    perform public.game_end(v_old_id);
  end loop;
  insert into public.game_sessions(id, parent_id, state)
    values (p_session_id, auth.uid(), jsonb_build_object(
      'boardSize', p_board_size, 'cardStones', to_jsonb(p_card_stones), 'challengeStones', to_jsonb(p_challenge_stones),
      'audience', p_audience, 'difficulty', p_difficulty, 'players', v_players,
      'turn', 0, 'phase', 'setup', 'boostUsed', false, 'challenge', null, 'winner', null,
      'lastEvent', 'The Game Master is preparing the board.'));
  for v_entry in select value from jsonb_array_elements(p_players) loop
    insert into public.game_players(session_id, slot, token_hash)
      values (p_session_id, v_index, v_entry->>'token_hash');
    v_index := v_index + 1;
  end loop;
  return p_session_id;
end;
$$;

create or replace function public.game_store_generated_v2(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_theme jsonb, p_cards jsonb,
  p_map_base64 text, p_stone_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if jsonb_typeof(p_theme->'landscape') is distinct from 'string'
     or char_length(btrim(p_theme->>'landscape')) not between 1 and 500 then
    raise exception 'Invalid game landscape';
  end if;
  perform public.game_store_generated(p_session_id, p_parent_id, p_generation_id, p_theme, p_cards,
                                      p_map_base64, p_stone_base64);
  update public.game_sessions
    set state = jsonb_set(state, '{theme,landscape}', p_theme->'landscape')
    where id = p_session_id and parent_id = p_parent_id;
end;
$$;

create or replace function public.game_map_context(p_session_id uuid, p_parent_id uuid, p_generation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_theme jsonb;
begin
  select s.state->'theme' into v_theme
    from public.game_sessions s join public.game_generation_jobs j on j.session_id = s.id
    where s.id = p_session_id and s.parent_id = p_parent_id and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup'
      and j.generation_id = p_generation_id and j.expires_at > clock_timestamp()
      and exists (select 1 from public.game_assets a where a.session_id = s.id);
  if v_theme is null then raise exception 'Prepared game not found'; end if;
  return v_theme;
end;
$$;

create or replace function public.game_store_map(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_map_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_image bytea;
begin
  if coalesce(char_length(p_map_base64), 0) not between 8 and 2796204 then raise exception 'Invalid map'; end if;
  v_image := decode(p_map_base64, 'base64');
  if octet_length(v_image) not between 4 and 2097152 or encode(substring(v_image from 1 for 3), 'hex') <> 'ffd8ff' then
    raise exception 'Invalid map';
  end if;
  perform 1 from public.game_sessions s join public.game_generation_jobs j on j.session_id = s.id
    where s.id = p_session_id and s.parent_id = p_parent_id and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup'
      and j.generation_id = p_generation_id and j.expires_at > clock_timestamp()
    for update of s, j;
  if not found then raise exception 'Map preparation expired or was cancelled'; end if;
  update public.game_assets set map_image = v_image where session_id = p_session_id;
  if not found then raise exception 'Prepared game art not found'; end if;
  update public.game_sessions set state = jsonb_set(state, '{theme,mapVersion}', to_jsonb(p_generation_id::text)),
    revision = revision + 1 where id = p_session_id;
  delete from public.game_generation_jobs where session_id = p_session_id and generation_id = p_generation_id;
end;
$$;

create or replace function public.game_start(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  perform 1 from public.game_sessions s where s.id = p_session_id and s.parent_id = auth.uid()
    and not s.ended and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup' for update;
  if not found then raise exception 'Prepare and review the game before starting'; end if;
  if exists (select 1 from public.game_generation_jobs j
             where j.session_id = p_session_id and j.expires_at > clock_timestamp()) then
    raise exception 'Wait for game preparation to finish';
  end if;
  update public.game_sessions s
    set state = jsonb_set(jsonb_set(s.state, '{phase}', '"roll"'::jsonb), '{lastEvent}', '"The game is ready."'::jsonb),
        revision = s.revision + 1
    where s.id = p_session_id and jsonb_typeof(s.state->'theme') = 'object'
      and jsonb_array_length(s.cards) >= 6
      and exists (select 1 from public.game_assets a where a.session_id = s.id);
  if not found then raise exception 'Prepare and review the game before starting'; end if;
end;
$$;

revoke all on function public.game_create_long_configured(integer, jsonb, integer[], integer[], uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.game_create_long_configured(integer, jsonb, integer[], integer[], uuid, text, text)
  to authenticated;
revoke all on function public.game_store_generated_v2(uuid, uuid, uuid, jsonb, jsonb, text, text),
  public.game_map_context(uuid, uuid, uuid), public.game_store_map(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.game_store_generated_v2(uuid, uuid, uuid, jsonb, jsonb, text, text),
  public.game_map_context(uuid, uuid, uuid), public.game_store_map(uuid, uuid, uuid, text) to service_role;
revoke all on function public.game_start(uuid) from public, anon, authenticated;
grant execute on function public.game_start(uuid) to authenticated;
