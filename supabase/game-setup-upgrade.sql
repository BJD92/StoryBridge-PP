-- Apply after game-multiplayer.sql. Existing games and the original game_create RPC remain unchanged.
create or replace function public.game_create_configured(
  p_board_size integer, p_players jsonb, p_card_stones integer[], p_session_id uuid,
  p_audience text, p_difficulty text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_audience is null or p_audience not in ('children', 'adult')
     or p_difficulty is null or p_difficulty not in ('easy', 'medium', 'hard')
     or jsonb_typeof(p_players) is distinct from 'array' then
    raise exception 'Invalid game setup';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_players) as p
    where jsonb_typeof(p) is distinct from 'object'
       or (p_audience = 'children' and coalesce(p->>'appearance', '') not in ('girl', 'boy'))
       or (p_audience = 'adult' and coalesce(p->>'appearance', '') not in ('woman', 'man'))
  ) then
    raise exception 'Choose an appearance for every player';
  end if;

  v_id := public.game_create(p_board_size, p_players, p_card_stones, p_session_id);
  update public.game_sessions as s
    set state = jsonb_set(
      jsonb_set(
        jsonb_set(s.state, '{audience}', to_jsonb(p_audience)),
        '{difficulty}', to_jsonb(p_difficulty)),
      '{players}', (
        select jsonb_agg(existing.player || jsonb_build_object('appearance', supplied.player->>'appearance')
                         order by existing.slot)
        from jsonb_array_elements(s.state->'players') with ordinality as existing(player, slot)
        join jsonb_array_elements(p_players) with ordinality as supplied(player, slot)
          on supplied.slot = existing.slot
      ))
    where s.id = v_id and s.parent_id = auth.uid();
  return v_id;
end;
$$;

revoke all on function public.game_create_configured(integer, jsonb, integer[], uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.game_create_configured(integer, jsonb, integer[], uuid, text, text)
  to authenticated;
