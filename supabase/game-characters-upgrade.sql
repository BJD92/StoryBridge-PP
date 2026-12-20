-- Apply after game-long-board-upgrade.sql.
create table if not exists public.game_character_staging (
  session_id uuid not null references public.game_generation_jobs(session_id) on delete cascade,
  generation_id uuid not null,
  slot integer not null check (slot between 0 and 9),
  image bytea not null check (octet_length(image) between 4 and 1048576),
  primary key (session_id, slot)
);

create table if not exists public.game_character_assets (
  session_id uuid not null references public.game_assets(session_id) on delete cascade,
  slot integer not null check (slot between 0 and 9),
  image bytea not null check (octet_length(image) between 4 and 1048576),
  primary key (session_id, slot)
);
alter table public.game_character_staging enable row level security;
alter table public.game_character_assets enable row level security;
revoke all on public.game_character_staging, public.game_character_assets from public, anon, authenticated;

create or replace function public.purge_expired_games()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.game_generation_jobs where expires_at <= clock_timestamp();
  delete from public.game_sessions where ended or expires_at <= clock_timestamp();
$$;

create or replace function public.game_stage_character_art(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_slot integer, p_image_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_image bytea;
begin
  if p_slot is null or p_slot not between 0 and 9
     or coalesce(char_length(p_image_base64), 0) not between 8 and 1398104 then
    raise exception 'Invalid character artwork';
  end if;
  v_image := decode(p_image_base64, 'base64');
  if octet_length(v_image) not between 4 and 1048576
     or encode(substring(v_image from 1 for 3), 'hex') <> 'ffd8ff' then
    raise exception 'Invalid character artwork';
  end if;
  perform 1 from public.game_sessions s join public.game_generation_jobs j on j.session_id = s.id
    where s.id = p_session_id and s.parent_id = p_parent_id and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup'
      and j.generation_id = p_generation_id and j.expires_at > clock_timestamp()
    for update of s, j;
  if not found then raise exception 'Character preparation expired or was cancelled'; end if;
  insert into public.game_character_staging(session_id, generation_id, slot, image)
    values (p_session_id, p_generation_id, p_slot, v_image)
    on conflict (session_id, slot) do update set generation_id = excluded.generation_id, image = excluded.image;
end;
$$;

create or replace function public.game_store_generated_v4(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_theme jsonb, p_cards jsonb,
  p_map_base64 text, p_stone_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_images bytea[];
  v_count integer;
begin
  if jsonb_typeof(p_theme->'characters') is distinct from 'array' then
    raise exception 'Invalid game characters';
  end if;
  if jsonb_array_length(p_theme->'characters') <> 10
     or exists (select 1 from jsonb_array_elements(p_theme->'characters') as item(value)
                where jsonb_typeof(item.value) is distinct from 'string'
                   or char_length(btrim(item.value #>> '{}')) not between 1 and 40)
     or (select count(distinct lower(btrim(value))) from jsonb_array_elements_text(p_theme->'characters')) <> 10 then
    raise exception 'Invalid game characters';
  end if;
  perform 1 from public.game_sessions s join public.game_generation_jobs j on j.session_id = s.id
    where s.id = p_session_id and s.parent_id = p_parent_id and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup'
      and j.generation_id = p_generation_id and j.expires_at > clock_timestamp()
    for update of s, j;
  if not found then raise exception 'Character preparation expired or was cancelled'; end if;
  select array_agg(image order by slot) into v_images from public.game_character_staging
    where session_id = p_session_id and generation_id = p_generation_id;
  if coalesce(cardinality(v_images), 0) <> 10 then raise exception 'Character artwork is incomplete'; end if;
  perform public.game_store_generated_v2(p_session_id, p_parent_id, p_generation_id, p_theme, p_cards,
                                         p_map_base64, p_stone_base64);
  delete from public.game_character_assets where session_id = p_session_id;
  insert into public.game_character_assets(session_id, slot, image)
    select p_session_id, index - 1, v_images[index] from generate_series(1, 10) as index;
  select jsonb_array_length(state->'players') into v_count from public.game_sessions where id = p_session_id;
  update public.game_sessions
    set state = state || jsonb_build_object(
      'theme', (state->'theme') || jsonb_build_object('characters', p_theme->'characters',
                                                     'characterVersion', p_generation_id::text),
      'characterSlots', (select jsonb_agg(index order by index) from generate_series(0, v_count - 1) as index))
    where id = p_session_id and parent_id = p_parent_id;
end;
$$;

create or replace function public.game_assign_character(p_session_id uuid, p_player integer, p_character integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state jsonb;
  v_slots jsonb;
  v_previous integer;
  v_other integer;
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then raise exception 'Game Master authentication required'; end if;
  select state into v_state from public.game_sessions
    where id = p_session_id and parent_id = auth.uid() and not ended
      and expires_at > clock_timestamp() and state->>'phase' = 'setup' for update;
  if not found then raise exception 'Character selection is not available'; end if;
  v_slots := v_state->'characterSlots';
  if jsonb_typeof(v_state->'theme'->'characters') is distinct from 'array'
     or jsonb_typeof(v_slots) is distinct from 'array'
     or p_player is null or p_player < 0 or p_player >= jsonb_array_length(v_slots)
     or p_character is null or p_character not between 0 and 9 then
    raise exception 'Invalid character selection';
  end if;
  v_previous := (v_slots->>p_player)::integer;
  select ordinality::integer - 1 into v_other from jsonb_array_elements_text(v_slots) with ordinality
    where value::integer = p_character limit 1;
  v_slots := jsonb_set(v_slots, array[p_player::text], to_jsonb(p_character));
  if v_other is not null and v_other <> p_player then
    v_slots := jsonb_set(v_slots, array[v_other::text], to_jsonb(v_previous));
  end if;
  update public.game_sessions set state = jsonb_set(state, '{characterSlots}', v_slots), revision = revision + 1
    where id = p_session_id;
end;
$$;

create or replace function public.game_host_character_art(p_session_id uuid, p_slot integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_image text;
begin
  select encode(a.image, 'base64') into v_image from public.game_character_assets a
    join public.game_sessions s on s.id = a.session_id
    where s.id = p_session_id and s.parent_id = auth.uid() and not s.ended
      and s.expires_at > clock_timestamp() and a.slot = p_slot;
  if v_image is null then raise exception 'Character artwork is not available'; end if;
  return v_image;
end;
$$;

create or replace function public.game_player_character_art(p_token text, p_connection text, p_slot integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_snapshot jsonb; v_image text;
begin
  v_snapshot := public.game_player_snapshot(p_token, p_connection);
  select encode(image, 'base64') into v_image from public.game_character_assets
    where session_id = (v_snapshot->>'id')::uuid and slot = p_slot;
  if v_image is null then raise exception 'Character artwork is not available'; end if;
  return v_image;
end;
$$;

create or replace function public.game_host_player_status(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_result jsonb;
begin
  if not exists (select 1 from public.game_sessions where id = p_session_id and parent_id = auth.uid()
                 and not ended and expires_at > clock_timestamp()) then
    raise exception 'Game is not available';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'slot', p.slot,
    'joined', p.connection_hash is not null or p.revoked_connection_hash is not null,
    'connected', p.connection_hash is not null and p.connection_expires_at > clock_timestamp()
                 and p.revoked_connection_hash is distinct from p.connection_hash) order by p.slot), '[]'::jsonb)
    into v_result from public.game_players p where p.session_id = p_session_id;
  return v_result;
end;
$$;

revoke all on function public.game_stage_character_art(uuid, uuid, uuid, integer, text),
  public.game_store_generated_v4(uuid, uuid, uuid, jsonb, jsonb, text, text),
  public.game_assign_character(uuid, integer, integer), public.game_host_character_art(uuid, integer),
  public.game_player_character_art(text, text, integer), public.game_host_player_status(uuid)
  from public, anon, authenticated;
grant execute on function public.game_stage_character_art(uuid, uuid, uuid, integer, text),
  public.game_store_generated_v4(uuid, uuid, uuid, jsonb, jsonb, text, text) to service_role;
grant execute on function public.game_assign_character(uuid, integer, integer),
  public.game_host_character_art(uuid, integer), public.game_host_player_status(uuid) to authenticated;
grant execute on function public.game_player_character_art(text, text, integer) to anon, authenticated;
