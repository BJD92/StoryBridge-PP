-- Apply after game-long-board-upgrade.sql. Existing games keep their saved pieces.
create or replace function public.game_create_token_configured(
  p_board_size integer, p_players jsonb, p_card_stones integer[], p_challenge_stones integer[],
  p_session_id uuid, p_audience text, p_difficulty text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_players jsonb;
  v_slots jsonb;
  v_id uuid;
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then
    raise exception 'Game Master access unavailable';
  end if;
  if p_audience is null or p_audience not in ('children', 'adult')
     or jsonb_typeof(p_players) is distinct from 'array' then
    raise exception 'Invalid game setup';
  end if;
  if jsonb_array_length(p_players) not between 2 and 10
     or exists (select 1 from jsonb_array_elements(p_players) as item(value)
                where jsonb_typeof(item.value) is distinct from 'object'
                   or jsonb_typeof(item.value->'token_index') is distinct from 'number'
                   or coalesce(item.value->>'token_index', '') !~ '^[0-9]$')
     or (select count(distinct value->>'token_index') from jsonb_array_elements(p_players)) <> jsonb_array_length(p_players) then
    raise exception 'Choose a different token for every player';
  end if;
  select jsonb_agg((value - 'token_index') || jsonb_build_object(
                     'appearance', case when p_audience = 'adult' then 'woman' else 'girl' end)
                   order by ordinality),
         jsonb_agg((value->>'token_index')::integer order by ordinality)
    into v_players, v_slots from jsonb_array_elements(p_players) with ordinality;
  v_id := public.game_create_long_configured(p_board_size, v_players, p_card_stones, p_challenge_stones,
                                             p_session_id, p_audience, p_difficulty);
  update public.game_sessions
    set state = jsonb_set(state, '{players}',
      (select jsonb_agg(value - 'appearance' order by ordinality)
       from jsonb_array_elements(state->'players') with ordinality))
      || jsonb_build_object('tokenSet', p_audience || '-v1', 'tokenSlots', v_slots)
    where id = v_id and parent_id = auth.uid();
  return v_id;
end;
$$;

revoke all on function public.game_create_token_configured(integer, jsonb, integer[], integer[], uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.game_create_token_configured(integer, jsonb, integer[], integer[], uuid, text, text)
  to authenticated;

create or replace function public.game_store_generated_tokens(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_theme jsonb, p_cards jsonb,
  p_map_base64 text, p_stone_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_theme jsonb;
  v_fixed_tokens boolean;
begin
  select state->'theme', state ? 'tokenSet' into v_old_theme, v_fixed_tokens
    from public.game_sessions where id = p_session_id and parent_id = p_parent_id for update;
  perform public.game_store_generated_v2(p_session_id, p_parent_id, p_generation_id, p_theme, p_cards,
                                         p_map_base64, p_stone_base64);
  if not v_fixed_tokens and jsonb_typeof(v_old_theme->'characters') = 'array' then
    update public.game_sessions set state = jsonb_set(state, '{theme,characters}', v_old_theme->'characters')
      where id = p_session_id and parent_id = p_parent_id;
  elsif not v_fixed_tokens and jsonb_typeof(v_old_theme->'pieces') = 'array' then
    update public.game_sessions set state = jsonb_set(state, '{theme,pieces}', v_old_theme->'pieces')
      where id = p_session_id and parent_id = p_parent_id;
  end if;
end;
$$;

revoke all on function public.game_store_generated_tokens(uuid, uuid, uuid, jsonb, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.game_store_generated_tokens(uuid, uuid, uuid, jsonb, jsonb, text, text)
  to service_role;
