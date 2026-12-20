-- Apply after game-card-close-order-upgrade.sql, before deploying the matching Game AI and website.
-- Existing adventures keep their rules; newly prepared games enable interactive puzzles, items and trails.
begin;

create or replace function public.game_challenge_view(p_challenge jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_result jsonb := p_challenge-'correctIndex'; v_interaction jsonb; v_preview jsonb;
begin
  if jsonb_typeof(p_challenge->'interaction')='object' then
    v_interaction := ((p_challenge->'interaction')-'solution'-'preview')||
      jsonb_build_object('length',jsonb_array_length(p_challenge->'interaction'->'solution'));
    if v_interaction->>'mode'='memory' and not coalesce((p_challenge->>'memoryHidden')::boolean,false) then
      select jsonb_agg(p_challenge->'answers'->(value::text)::integer order by ordinal)
      into v_preview from jsonb_array_elements(p_challenge->'interaction'->'solution') with ordinality as sequence(value,ordinal);
      v_interaction := v_interaction||jsonb_build_object('preview',v_preview);
    end if;
    v_result := jsonb_set(v_result,'{interaction}',v_interaction);
  end if;
  return v_result;
end;
$$;

create or replace function public.game_player_snapshot(p_token text,p_connection text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_player public.game_players%rowtype; v_game public.game_sessions%rowtype; v_connection_hash text;
  v_now timestamptz; v_state jsonb;
begin
  if coalesce(p_token,'') !~ '^[a-fA-F0-9]{64}$' or coalesce(p_connection,'') !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid player connection';
  end if;
  v_connection_hash := encode(extensions.digest(p_connection,'sha256'),'hex');
  select * into v_player from public.game_players where token_hash=encode(extensions.digest(p_token,'sha256'),'hex') for update;
  if not found then raise exception 'Game link not found'; end if;
  select * into v_game from public.game_sessions where id=v_player.session_id;
  v_now := clock_timestamp();
  if not found or v_game.ended then raise exception 'Game has ended'; end if;
  if v_game.saved_until is not null then raise exception 'Game is saved and closed'; end if;
  if v_game.expires_at<=v_now then raise exception 'Game has ended'; end if;
  if v_game.state->>'phase'='setup' then raise exception 'Game is not ready'; end if;
  if v_player.revoked_connection_hash=v_connection_hash then raise exception 'Player connection released'; end if;
  if v_player.connection_hash is distinct from v_connection_hash and v_player.connection_expires_at>v_now then
    raise exception 'Player link already in use';
  end if;
  update public.game_players set connection_hash=v_connection_hash,connection_expires_at=v_now+interval '2 minutes' where id=v_player.id;
  v_state := v_game.state;
  if jsonb_typeof(v_state->'challenge')='object' then
    v_state:=jsonb_set(v_state,'{challenge}',public.game_challenge_view(v_state->'challenge'));
  end if;
  return jsonb_build_object('id',v_game.id,'revision',v_game.revision,'slot',v_player.slot,'state',v_state);
end;
$$;

create or replace function public.game_generation_layout(p_session_id uuid,p_parent_id uuid,p_generation_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_size integer;
begin
  v_size := public.game_generation_board(p_session_id,p_parent_id,p_generation_id);
  return (select jsonb_build_object('boardSize',v_size,'cardStones',state->'cardStones',
    'challengeStones',coalesce(state->'challengeStones','[]'::jsonb))
    from public.game_sessions where id=p_session_id and parent_id=p_parent_id);
end;
$$;

create or replace function public.game_store_generated_tokens(
  p_session_id uuid,p_parent_id uuid,p_generation_id uuid,p_theme jsonb,p_cards jsonb,p_map_base64 text,p_stone_base64 text
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old_theme jsonb; v_fixed_tokens boolean;
begin
  select state->'theme',state ? 'tokenSet' into v_old_theme,v_fixed_tokens
    from public.game_sessions where id=p_session_id and parent_id=p_parent_id for update;
  perform public.game_store_generated_v2(p_session_id,p_parent_id,p_generation_id,p_theme,p_cards,p_map_base64,p_stone_base64);
  if not v_fixed_tokens and jsonb_typeof(v_old_theme->'characters')='array' then
    update public.game_sessions set state=jsonb_set(state,'{theme,characters}',v_old_theme->'characters')
      where id=p_session_id and parent_id=p_parent_id;
  elsif not v_fixed_tokens and jsonb_typeof(v_old_theme->'pieces')='array' then
    update public.game_sessions set state=jsonb_set(state,'{theme,pieces}',v_old_theme->'pieces')
      where id=p_session_id and parent_id=p_parent_id;
  end if;
  if p_theme->>'adventureVersion'='1' then
    if jsonb_typeof(p_theme->'routes') is distinct from 'array' or jsonb_array_length(p_theme->'routes')>3 then
      raise exception 'Invalid adventure routes';
    end if;
    update public.game_sessions set state=state||jsonb_build_object('adventureVersion',1,'routes',p_theme->'routes',
      'players',(select jsonb_agg(p.value||jsonb_build_object(
        'inventory',coalesce(p.value->'inventory','[]'::jsonb),
        'visitedRoutes',coalesce(p.value->'visitedRoutes','[]'::jsonb)) order by p.ordinality)
        from jsonb_array_elements(state->'players') with ordinality as p(value,ordinality)))
      where id=p_session_id and parent_id=p_parent_id;
  end if;
end;
$$;

create or replace function public.game_host_skip_turn(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_next integer; v_state jsonb; v_key text; v_name text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  select * into v_game from public.game_sessions where id=p_session_id and parent_id=auth.uid() and not ended
    and saved_until is null and expires_at>clock_timestamp() for update;
  if not found or v_game.state->>'phase' not in ('roll','challenge','card','offer','route') then
    raise exception 'Game turn is not available';
  end if;
  v_next := public.game_turn_slot(v_game.state,false);
  v_name := v_game.state->'players'->(v_game.state->>'turn')::integer->>'name';
  v_state := v_game.state-'pendingCard'-'cardRevealed'-'routePending'-'itemsPending';
  if v_game.state->>'phase'='challenge' then v_key := 'challenge:'||(v_game.state->'lastMove'->>'number');
  elsif v_game.state->'lastMove'->>'kind'='card' then v_key := 'card:'||(v_game.state->'lastMove'->>'number'); end if;
  if v_key is not null then
    v_state := jsonb_set(v_state,'{noticeVisibility}',jsonb_build_object('key',v_key,'open',false,
      'version',coalesce((v_state->'noticeVisibility'->>'version')::bigint,0)+1));
  end if;
  update public.game_sessions set state=v_state||jsonb_build_object('turn',v_next,'phase','roll','challenge',null,
    'turnReadyAt',floor(extract(epoch from clock_timestamp())*1000)::bigint+3000,'boostUsed',false,'itemUsed',false,
    'lastEvent','The Game Master skipped '||v_name||'''s turn.'),revision=revision+1 where id=p_session_id;
end;
$$;

create or replace function public.game_save_close(p_session_id uuid,p_host_slot integer default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if p_host_slot is not null and p_host_slot<>0 then raise exception 'Invalid host player'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:'||auth.uid()::text,0));
  perform 1 from public.game_players p join public.game_sessions s on s.id=p.session_id
    where s.id=p_session_id and s.parent_id=auth.uid() order by p.slot for update of p;
  perform 1 from public.game_sessions where id=p_session_id and parent_id=auth.uid()
    and not ended and saved_until is null and expires_at>clock_timestamp()
    and state->>'phase' in ('roll','challenge','card','offer','route') for update;
  if not found then raise exception 'Only an active, started game can be saved'; end if;
  if exists(select 1 from public.game_generation_jobs where session_id=p_session_id and expires_at>clock_timestamp()) then
    raise exception 'Wait for game preparation to finish before saving';
  end if;
  update public.game_sessions set saved_until=clock_timestamp()+interval '8 days',
    host_slot=coalesce(p_host_slot,host_slot),state=state-'turnReadyAt',revision=revision+1 where id=p_session_id;
  delete from public.game_join_codes c using public.game_players p where c.player_id=p.id and p.session_id=p_session_id;
  update public.game_players set connection_hash=null,connection_expires_at=null,revoked_connection_hash=null where session_id=p_session_id;
end;
$$;

revoke all on function public.game_challenge_view(jsonb),
  public.game_generation_layout(uuid,uuid,uuid),public.game_store_generated_tokens(uuid,uuid,uuid,jsonb,jsonb,text,text)
  from public,anon,authenticated;
grant execute on function public.game_generation_layout(uuid,uuid,uuid),
  public.game_store_generated_tokens(uuid,uuid,uuid,jsonb,jsonb,text,text) to service_role;
revoke all on function public.game_player_snapshot(text,text),public.game_host_skip_turn(uuid),
  public.game_save_close(uuid,integer) from public,anon,authenticated;
grant execute on function public.game_player_snapshot(text,text) to anon,authenticated;
grant execute on function public.game_host_skip_turn(uuid),public.game_save_close(uuid,integer) to authenticated;
commit;
