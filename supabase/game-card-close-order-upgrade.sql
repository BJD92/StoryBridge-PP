-- Apply after game-feedback-upgrade.sql. Existing turn orders and progress are preserved.
begin;

create or replace function public.game_assign_turn_order()
returns trigger language plpgsql set search_path = '' as $$
declare v_count integer; v_order jsonb;
begin
  if new.state->>'phase'='setup' then
    if jsonb_typeof(new.state->'players') is distinct from 'array' then raise exception 'Invalid game players'; end if;
    v_count := jsonb_array_length(new.state->'players');
    if v_count not between 2 and 10 then raise exception 'Invalid game players'; end if;
    select jsonb_agg(slot order by random(),slot) into v_order from generate_series(0,v_count-1) slot;
    new.state := new.state || jsonb_build_object('turnOrder',v_order);
  end if;
  return new;
end;
$$;
drop trigger if exists game_shuffle_order on public.game_sessions;
create trigger game_shuffle_order before insert on public.game_sessions
  for each row execute function public.game_assign_turn_order();

create or replace function public.game_turn_slot(p_state jsonb,p_first boolean)
returns integer language plpgsql set search_path = '' as $$
declare v_count integer; v_turn integer; v_index integer; v_order jsonb:=p_state->'turnOrder';
begin
  v_count := jsonb_array_length(p_state->'players');
  if v_count not between 2 and 10 then raise exception 'Invalid game players'; end if;
  if not (p_state ? 'turnOrder') then
    if p_first then return floor(random()*v_count)::integer; end if;
    return ((p_state->>'turn')::integer+1)%v_count;
  end if;
  if jsonb_typeof(v_order) is distinct from 'array' then raise exception 'Invalid turn order'; end if;
  if jsonb_array_length(v_order)<>v_count
    or exists(select 1 from jsonb_array_elements(v_order) item where item::text !~ '^[0-9]+$') then
    raise exception 'Invalid turn order';
  end if;
  if (select count(distinct item) from jsonb_array_elements(v_order) item)<>v_count
    or exists(select 1 from jsonb_array_elements(v_order) item where item::text::integer>=v_count) then
    raise exception 'Invalid turn order';
  end if;
  if p_first then return (v_order->>0)::integer; end if;
  v_turn := (p_state->>'turn')::integer;
  select ordinality::integer into v_index from jsonb_array_elements(v_order) with ordinality
    where value::text::integer=v_turn;
  if not found then raise exception 'Invalid turn order'; end if;
  return (v_order->>(v_index%v_count))::integer;
end;
$$;

create or replace function public.game_start(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_turn integer;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  select * into v_game from public.game_sessions where id=p_session_id and parent_id=auth.uid() and not ended
    and saved_until is null and expires_at>clock_timestamp() and state->>'phase'='setup' for update;
  if not found then raise exception 'Prepare and review the game before starting'; end if;
  if exists(select 1 from public.game_generation_jobs where session_id=p_session_id and expires_at>clock_timestamp()) then
    raise exception 'Wait for game preparation to finish';
  end if;
  if jsonb_typeof(v_game.state->'theme') is distinct from 'object' or jsonb_array_length(v_game.cards)<6
    or not exists(select 1 from public.game_assets where session_id=p_session_id) then
    raise exception 'Prepare and review the game before starting';
  end if;
  v_turn := public.game_turn_slot(v_game.state,true);
  update public.game_sessions set state=state||jsonb_build_object('phase','roll','turn',v_turn,
    'lastEvent',(state->'players'->v_turn->>'name')||' was chosen to go first!'),revision=revision+1 where id=p_session_id;
end;
$$;

create or replace function public.game_host_skip_turn(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_next integer; v_state jsonb; v_key text; v_name text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  select * into v_game from public.game_sessions where id=p_session_id and parent_id=auth.uid() and not ended
    and saved_until is null and expires_at>clock_timestamp() for update;
  if not found or v_game.state->>'phase' not in ('roll','challenge','card','offer') then
    raise exception 'Game turn is not available';
  end if;
  v_next := public.game_turn_slot(v_game.state,false);
  v_name := v_game.state->'players'->(v_game.state->>'turn')::integer->>'name';
  v_state := v_game.state-'pendingCard'-'cardRevealed';
  if v_game.state->>'phase'='challenge' then v_key := 'challenge:'||(v_game.state->'lastMove'->>'number');
  elsif v_game.state->'lastMove'->>'kind'='card' then v_key := 'card:'||(v_game.state->'lastMove'->>'number'); end if;
  if v_key is not null then
    v_state := jsonb_set(v_state,'{noticeVisibility}',jsonb_build_object('key',v_key,'open',false,
      'version',coalesce((v_state->'noticeVisibility'->>'version')::bigint,0)+1));
  end if;
  update public.game_sessions set state=v_state||jsonb_build_object('turn',v_next,'phase','roll','challenge',null,
    'turnReadyAt',floor(extract(epoch from clock_timestamp())*1000)::bigint+3000,'boostUsed',false,
    'lastEvent','The Game Master skipped '||v_name||'''s turn.'),revision=revision+1 where id=p_session_id;
end;
$$;

create or replace function public.game_player_notice(p_token text,p_connection text,p_key text,p_open boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_snapshot jsonb; v_state jsonb;
begin
  v_snapshot := public.game_player_snapshot(p_token,p_connection);
  v_state := v_snapshot->'state';
  if p_key='card:'||(v_state->'lastMove'->>'number') and v_state->'lastMove'->>'kind'='card' then
    if (v_snapshot->>'slot')::integer is distinct from (v_state->'lastMove'->>'slot')::integer then
      raise exception 'Only the player whose card it is can close it';
    end if;
    if p_open then raise exception 'Adventure cards cannot be reopened'; end if;
    if v_state->>'phase'='card' then raise exception 'Close your card to complete the turn'; end if;
  end if;
  perform public.game_change_notice((v_snapshot->>'id')::uuid,p_key,p_open);
  return public.game_player_snapshot(p_token,p_connection);
end;
$$;

create or replace function public.game_host_notice(p_session_id uuid,p_key text,p_open boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_state jsonb;
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then raise exception 'Game Master access unavailable'; end if;
  select state into v_state from public.game_sessions where id=p_session_id and parent_id=auth.uid() for update;
  if not found then raise exception 'Game dialog is unavailable'; end if;
  if p_key='card:'||(v_state->'lastMove'->>'number') and v_state->'lastMove'->>'kind'='card' then
    raise exception 'Only the player whose card it is can close it';
  end if;
  perform public.game_change_notice(p_session_id,p_key,p_open);
  return (select state from public.game_sessions where id=p_session_id);
end;
$$;

-- Previously dismissed, unfinished cards need to be visible for their owner to close.
-- The transaction's table lock keeps this repair from renewing activity or changing saves.
alter table public.game_sessions disable trigger game_activity;
update public.game_sessions set state=state-'noticeVisibility',revision=revision+1
  where not ended and state->>'phase'='card' and state->>'cardRevealed'='true'
    and state->'noticeVisibility'->>'key'='card:'||(state->'lastMove'->>'number')
    and state->'noticeVisibility'->>'open'='false';
alter table public.game_sessions enable trigger game_activity;

revoke all on function public.game_assign_turn_order(),public.game_turn_slot(jsonb,boolean) from public,anon,authenticated;
revoke all on function public.game_start(uuid),public.game_host_skip_turn(uuid),
  public.game_player_notice(text,text,text,boolean),public.game_host_notice(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.game_start(uuid),public.game_host_skip_turn(uuid),
  public.game_host_notice(uuid,text,boolean) to authenticated;
grant execute on function public.game_player_notice(text,text,text,boolean) to anon,authenticated;
notify pgrst,'reload schema';
commit;
