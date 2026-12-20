-- Apply after game-long-board-upgrade.sql.
create or replace function public.game_store_generated_v3(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_theme jsonb, p_cards jsonb,
  p_map_base64 text, p_stone_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if jsonb_typeof(p_theme->'pieces') is distinct from 'array' then
    raise exception 'Invalid themed player pieces';
  end if;
  if jsonb_array_length(p_theme->'pieces') <> 10
     or exists (select 1 from jsonb_array_elements(p_theme->'pieces') as item(value)
                where jsonb_typeof(item.value) is distinct from 'string'
                   or char_length(btrim(item.value #>> '{}')) not between 1 and 16)
     or (select count(distinct value) from jsonb_array_elements_text(p_theme->'pieces')) <> 10 then
    raise exception 'Invalid themed player pieces';
  end if;
  perform public.game_store_generated_v2(p_session_id, p_parent_id, p_generation_id, p_theme, p_cards,
                                         p_map_base64, p_stone_base64);
  update public.game_sessions
    set state = jsonb_set(state, '{theme,pieces}', p_theme->'pieces')
    where id = p_session_id and parent_id = p_parent_id;
end;
$$;

revoke all on function public.game_store_generated_v3(uuid, uuid, uuid, jsonb, jsonb, text, text)
  from public, anon, authenticated;
grant execute on function public.game_store_generated_v3(uuid, uuid, uuid, jsonb, jsonb, text, text)
  to service_role;
