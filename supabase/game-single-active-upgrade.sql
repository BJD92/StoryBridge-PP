-- Apply after game-multiplayer.sql and game-setup-upgrade.sql.
-- Replacing a game ends the owner's previous games in the same transaction.
create or replace function public.game_create(
  p_board_size integer, p_players jsonb, p_card_stones integer[], p_session_id uuid default gen_random_uuid()
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_old_id uuid;
  v_entry jsonb;
  v_index integer := 0;
  v_players jsonb := '[]'::jsonb;
  v_name text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  if p_session_id is null or p_board_size is null or p_board_size not in (20, 30, 40, 50)
     or jsonb_typeof(p_players) is distinct from 'array'
     or p_card_stones is null or cardinality(p_card_stones) = 0
     or array_ndims(p_card_stones) <> 1 then
    raise exception 'Invalid game setup';
  end if;
  if jsonb_array_length(p_players) not between 2 and 10 then raise exception 'Invalid game setup'; end if;
  if exists (select 1 from unnest(p_card_stones) as s
             where s is null or s < 1 or s >= p_board_size)
     or cardinality(p_card_stones) <> (select count(distinct s) from unnest(p_card_stones) as s) then
    raise exception 'Invalid card stones';
  end if;
  for v_entry in select value from jsonb_array_elements(p_players) loop
    v_name := btrim(v_entry->>'name');
    if jsonb_typeof(v_entry) is distinct from 'object' or v_name is null
       or char_length(v_name) not between 1 and 32
       or coalesce(v_entry->>'token_hash', '') !~ '^[a-f0-9]{64}$' then
      raise exception 'Invalid player';
    end if;
    v_players := v_players || jsonb_build_array(jsonb_build_object('name', v_name, 'position', 0, 'points', 0));
  end loop;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:' || auth.uid()::text, 0));
  for v_old_id in
    select id from public.game_sessions where parent_id = auth.uid() and not ended order by id
  loop
    perform public.game_end(v_old_id);
  end loop;

  insert into public.game_sessions(id, parent_id, state)
    values (p_session_id, auth.uid(), jsonb_build_object(
      'boardSize', p_board_size, 'cardStones', to_jsonb(p_card_stones),
      'players', v_players, 'turn', 0, 'phase', 'setup', 'boostUsed', false,
      'challenge', null, 'winner', null, 'lastEvent', 'The Game Master is preparing the board.'))
    returning id into v_id;
  for v_entry in select value from jsonb_array_elements(p_players) loop
    insert into public.game_players(session_id, slot, token_hash)
      values (v_id, v_index, v_entry->>'token_hash');
    v_index := v_index + 1;
  end loop;
  return v_id;
end;
$$;

revoke all on function public.game_create(integer, jsonb, integer[], uuid) from public, anon, authenticated;
grant execute on function public.game_create(integer, jsonb, integer[], uuid) to authenticated;

create or replace function public.game_create_single_configured(
  p_board_size integer, p_players jsonb, p_card_stones integer[], p_session_id uuid,
  p_audience text, p_difficulty text
)
returns uuid
language sql
set search_path = ''
as $$
  select public.game_create_configured(p_board_size, p_players, p_card_stones, p_session_id, p_audience, p_difficulty);
$$;

revoke all on function public.game_create_single_configured(integer, jsonb, integer[], uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.game_create_single_configured(integer, jsonb, integer[], uuid, text, text)
  to authenticated;
