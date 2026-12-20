-- Apply after game-turn-flow-upgrade.sql.
begin;

create or replace function public.game_change_notice(p_session_id uuid, p_key text, p_open boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_key text;
begin
  if p_open is null then raise exception 'Invalid dialog visibility'; end if;
  select * into v_game from public.game_sessions where id=p_session_id and not ended
    and saved_until is null and expires_at>clock_timestamp() for update;
  if not found then raise exception 'Game dialog is unavailable'; end if;
  if v_game.state->>'phase'='challenge' then
    v_key := 'challenge:' || (v_game.state->'lastMove'->>'number');
  elsif v_game.state->'lastMove'->>'kind'='card'
    and jsonb_typeof(v_game.state->'lastMove'->'event')='string' then
    v_key := 'card:' || (v_game.state->'lastMove'->>'number');
  end if;
  if v_key is null or p_key is distinct from v_key then raise exception 'This dialog is no longer current'; end if;
  if v_game.state->'noticeVisibility'->>'key' is distinct from p_key
    or (v_game.state->'noticeVisibility'->>'open')::boolean is distinct from p_open then
    update public.game_sessions set state=jsonb_set(state,'{noticeVisibility}',jsonb_build_object(
      'key',p_key,'open',p_open,'version',coalesce((state->'noticeVisibility'->>'version')::bigint,0)+1)),
      revision=revision+1 where id=p_session_id;
  end if;
end;
$$;

create or replace function public.game_player_notice(p_token text, p_connection text, p_key text, p_open boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_snapshot jsonb;
begin
  v_snapshot := public.game_player_snapshot(p_token,p_connection);
  perform public.game_change_notice((v_snapshot->>'id')::uuid,p_key,p_open);
  return public.game_player_snapshot(p_token,p_connection);
end;
$$;

create or replace function public.game_host_notice(p_session_id uuid, p_key text, p_open boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then raise exception 'Game Master access unavailable'; end if;
  perform 1 from public.game_sessions where id=p_session_id and parent_id=auth.uid() for update;
  if not found then raise exception 'Game dialog is unavailable'; end if;
  perform public.game_change_notice(p_session_id,p_key,p_open);
  return (select state from public.game_sessions where id=p_session_id);
end;
$$;

create or replace function public.game_generation_board(p_session_id uuid,p_parent_id uuid,p_generation_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_size integer;
begin
  select (s.state->>'boardSize')::integer into v_size
    from public.game_sessions s join public.game_generation_jobs j on j.session_id=s.id
    where s.id=p_session_id and s.parent_id=p_parent_id and not s.ended and s.saved_until is null
      and s.expires_at>clock_timestamp() and s.state->>'phase'='setup'
      and j.generation_id=p_generation_id and j.expires_at>clock_timestamp();
  if not found then raise exception 'Game preparation expired or was cancelled'; end if;
  return v_size;
end;
$$;

create or replace function public.game_store_generated(
  p_session_id uuid,p_parent_id uuid,p_generation_id uuid,p_theme jsonb,p_cards jsonb,
  p_map_base64 text,p_stone_base64 text
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_image bytea; v_stone bytea;
begin
  if jsonb_typeof(p_theme) is distinct from 'object'
    or coalesce(p_theme->>'title','')='' or char_length(p_theme->>'title')>80
    or coalesce(p_theme->>'stone','') not in ('leaf','shell','gem','star','gear','pebble')
    or coalesce(p_theme->>'palette','') not in ('forest','ocean','cosmic','sunset','royal')
    or jsonb_typeof(p_cards) is distinct from 'array'
    or coalesce(char_length(p_map_base64),0) not between 8 and 2796204
    or coalesce(char_length(p_stone_base64),0) not between 8 and 1398104 then
    raise exception 'Invalid generated game';
  end if;
  if jsonb_array_length(p_cards) not between 6 and 22 then raise exception 'Invalid generated cards'; end if;
  v_image := decode(p_map_base64,'base64'); v_stone := decode(p_stone_base64,'base64');
  if octet_length(v_image) not between 4 and 2097152 or encode(substring(v_image from 1 for 3),'hex')<>'ffd8ff'
    or octet_length(v_stone) not between 4 and 1048576 or encode(substring(v_stone from 1 for 3),'hex')<>'ffd8ff' then
    raise exception 'Invalid game images';
  end if;
  perform 1 from public.game_sessions s join public.game_generation_jobs j on j.session_id=s.id
    where s.id=p_session_id and s.parent_id=p_parent_id and not s.ended and s.saved_until is null
      and s.expires_at>clock_timestamp() and s.state->>'phase'='setup'
      and j.generation_id=p_generation_id and j.expires_at>clock_timestamp() for update of s,j;
  if not found then raise exception 'Game preparation expired or was cancelled'; end if;
  insert into public.game_assets(session_id,map_image,stone_image) values(p_session_id,v_image,v_stone)
    on conflict(session_id) do update set map_image=excluded.map_image,stone_image=excluded.stone_image;
  update public.game_sessions set cards=p_cards,state=jsonb_set(state,'{theme}',jsonb_build_object(
    'title',p_theme->>'title','stone',p_theme->>'stone','palette',p_theme->>'palette','mapVersion',p_generation_id::text)),
    revision=revision+1 where id=p_session_id;
  delete from public.game_generation_jobs where session_id=p_session_id and generation_id=p_generation_id;
end;
$$;

revoke all on function public.game_change_notice(uuid,text,boolean),
  public.game_generation_board(uuid,uuid,uuid),public.game_store_generated(uuid,uuid,uuid,jsonb,jsonb,text,text)
  from public,anon,authenticated;
grant execute on function public.game_generation_board(uuid,uuid,uuid),
  public.game_store_generated(uuid,uuid,uuid,jsonb,jsonb,text,text) to service_role;
revoke all on function public.game_player_notice(text,text,text,boolean),public.game_host_notice(uuid,text,boolean)
  from public,anon,authenticated;
grant execute on function public.game_player_notice(text,text,text,boolean) to anon,authenticated;
grant execute on function public.game_host_notice(uuid,text,boolean) to authenticated;
commit;
