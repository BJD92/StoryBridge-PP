-- Apply after all Story/Game upgrades, including cleanup-sessions.sql and game-code-expiry-upgrade.sql.
begin;

alter table public.adventure_sessions add column if not exists last_activity_at timestamptz not null default clock_timestamp();
alter table public.game_sessions add column if not exists last_activity_at timestamptz not null default clock_timestamp();
alter table public.game_sessions add column if not exists saved_until timestamptz;
alter table public.game_sessions add column if not exists host_slot integer check (host_slot is null or host_slot = 0);
alter table public.game_sessions alter column expires_at set default (clock_timestamp() + interval '5 hours');
update public.game_sessions set expires_at = last_activity_at + interval '5 hours'
  where not ended and saved_until is null and expires_at > clock_timestamp();

create or replace function public.story_lifecycle_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.ended then
    if old.last_activity_at <= clock_timestamp() - interval '2 hours' then
      raise exception 'Adventure has expired after two hours of inactivity';
    end if;
    if (to_jsonb(new) - array['remaining_seconds','timer_updated_at','updated_at','host_seen_at','last_activity_at']) is distinct from
       (to_jsonb(old) - array['remaining_seconds','timer_updated_at','updated_at','host_seen_at','last_activity_at']) then
      new.last_activity_at := clock_timestamp();
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.story_lifecycle_update() from public, anon, authenticated;
drop trigger if exists story_activity on public.adventure_sessions;
create trigger story_activity before update on public.adventure_sessions
  for each row execute function public.story_lifecycle_update();

create or replace function public.game_lifecycle_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.last_activity_at := clock_timestamp();
    new.expires_at := new.last_activity_at + interval '5 hours';
  elsif new.ended then
    new.saved_until := null;
  elsif old.saved_until is not null then
    if new.saved_until is null then
      if old.saved_until <= clock_timestamp() then raise exception 'Saved game has expired'; end if;
      new.last_activity_at := clock_timestamp();
      new.expires_at := new.last_activity_at + interval '5 hours';
    elsif new.state is distinct from old.state or new.last_activity_at is distinct from old.last_activity_at
        or new.expires_at is distinct from old.expires_at then
      raise exception 'Game is saved and closed';
    end if;
  else
    if old.expires_at <= clock_timestamp() then raise exception 'Game has expired after five hours of inactivity'; end if;
    if new.saved_until is not null then
      new.expires_at := new.saved_until - interval '8 days';
    elsif new.state is distinct from old.state then
      new.last_activity_at := clock_timestamp();
      new.expires_at := new.last_activity_at + interval '5 hours';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.game_lifecycle_update() from public, anon, authenticated;
drop trigger if exists game_activity on public.game_sessions;
create trigger game_activity before insert or update on public.game_sessions
  for each row execute function public.game_lifecycle_update();

create or replace function public.parent_heartbeat(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  update public.adventure_sessions set last_activity_at = clock_timestamp()
    where id = p_session_id and parent_id = auth.uid() and not ended
      and last_activity_at > clock_timestamp() - interval '2 hours';
  if not found then raise exception 'Adventure has ended or expired'; end if;
end;
$$;

create or replace function public.story_player_activity(p_token text, p_connection text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_player uuid;
begin
  v_player := public.lock_player_connection(p_token, p_connection, false);
  update public.adventure_sessions s set last_activity_at = clock_timestamp()
    from public.adventure_participants p where p.id = v_player and s.id = p.session_id and not s.ended
      and s.last_activity_at > clock_timestamp() - interval '2 hours';
  if not found then raise exception 'Adventure has ended or expired'; end if;
end;
$$;
revoke all on function public.story_player_activity(text,text) from public, anon, authenticated;
grant execute on function public.story_player_activity(text,text) to anon, authenticated;

create or replace function public.game_host_activity(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_now timestamptz;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  v_now := clock_timestamp();
  update public.game_sessions set last_activity_at = v_now, expires_at = v_now + interval '5 hours'
    where id = p_session_id and parent_id = auth.uid() and not ended and saved_until is null
      and expires_at > clock_timestamp();
  if not found then raise exception 'Game is saved, ended or expired'; end if;
end;
$$;
revoke all on function public.game_host_activity(uuid) from public, anon, authenticated;
grant execute on function public.game_host_activity(uuid) to authenticated;

create or replace function public.game_player_activity(p_token text, p_connection text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_now timestamptz;
begin
  if coalesce(p_token,'') !~ '^[a-fA-F0-9]{64}$' or coalesce(p_connection,'') !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid player connection';
  end if;
  v_now := clock_timestamp();
  update public.game_sessions s set last_activity_at = v_now, expires_at = v_now + interval '5 hours'
    from public.game_players p where p.session_id = s.id and not s.ended and s.saved_until is null
      and s.expires_at > clock_timestamp()
      and p.token_hash = encode(extensions.digest(p_token,'sha256'),'hex')
      and p.connection_hash = encode(extensions.digest(p_connection,'sha256'),'hex')
      and p.connection_expires_at > clock_timestamp()
      and p.revoked_connection_hash is distinct from p.connection_hash;
  if not found then raise exception 'Game connection is saved, unavailable or expired'; end if;
end;
$$;
revoke all on function public.game_player_activity(text,text) from public, anon, authenticated;
grant execute on function public.game_player_activity(text,text) to anon, authenticated;

create or replace function public.end_idle_adventures(p_idle interval default interval '2 hours')
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if p_idle is distinct from interval '2 hours' then raise exception 'Story inactivity expiry is two hours'; end if;
  update public.adventure_sessions set ended = true, ended_by_parent = true, paused = true,
    choice_override = false, timer_updated_at = null, updated_at = clock_timestamp()
    where not ended and last_activity_at <= clock_timestamp() - interval '2 hours';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.end_idle_adventures(interval) from public, anon, authenticated;
grant execute on function public.end_idle_adventures(interval) to service_role;

create or replace function public.purge_expired_games()
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.game_sessions where ended
    or (saved_until is null and expires_at <= clock_timestamp())
    or (saved_until is not null and saved_until <= clock_timestamp());
  delete from public.game_generation_jobs where expires_at <= clock_timestamp();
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
    and state->>'phase' in ('roll','challenge','card') for update;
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
revoke all on function public.game_save_close(uuid,integer) from public, anon, authenticated;
grant execute on function public.game_save_close(uuid,integer) to authenticated;

create or replace function public.game_reactivate(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_game public.game_sessions%rowtype; v_player record; v_token text; v_players jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then raise exception 'Game Master access unavailable'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:' || auth.uid()::text,0));
  perform 1 from public.game_players p join public.game_sessions s on s.id=p.session_id
    where s.id=p_session_id and s.parent_id=auth.uid() order by p.slot for update of p;
  select * into v_game from public.game_sessions where id=p_session_id and parent_id=auth.uid()
    and not ended and saved_until > clock_timestamp() for update;
  if not found then raise exception 'Saved game has ended or expired'; end if;
  if exists(select 1 from public.game_sessions where parent_id=auth.uid() and id<>p_session_id
      and not ended and saved_until is null and expires_at > clock_timestamp()) then
    raise exception 'Save or end your active game before reactivating another';
  end if;
  for v_player in select id,slot from public.game_players where session_id=p_session_id order by slot loop
    v_token := encode(extensions.gen_random_bytes(32),'hex');
    update public.game_players set token_hash=encode(extensions.digest(v_token,'sha256'),'hex'),
      connection_hash=null, connection_expires_at=null, revoked_connection_hash=null where id=v_player.id;
    v_players := v_players || jsonb_build_array(jsonb_build_object('slot',v_player.slot,
      'name',v_game.state->'players'->v_player.slot->>'name','token',v_token,
      'host',coalesce(v_player.slot=v_game.host_slot,false)));
  end loop;
  if jsonb_array_length(v_players) <> jsonb_array_length(v_game.state->'players') then
    raise exception 'Saved player roster is incomplete';
  end if;
  update public.game_sessions set saved_until=null, revision=revision+1 where id=p_session_id;
  return jsonb_build_object('session_id',p_session_id,'players',v_players);
end;
$$;
revoke all on function public.game_reactivate(uuid) from public, anon, authenticated;
grant execute on function public.game_reactivate(uuid) to authenticated;

create or replace function public.story_can_generate(p_session_id uuid,p_parent_id uuid)
returns boolean language sql security definer set search_path = '' as $$
  select not exists(select 1 from public.adventure_sessions where id=p_session_id)
    or exists(select 1 from public.adventure_sessions where id=p_session_id and parent_id=p_parent_id
      and not ended and last_activity_at > clock_timestamp()-interval '2 hours');
$$;
revoke all on function public.story_can_generate(uuid,uuid) from public, anon, authenticated;
grant execute on function public.story_can_generate(uuid,uuid) to service_role;

create index if not exists story_activity_expiry on public.adventure_sessions(last_activity_at) where not ended;
create index if not exists game_saved_expiry on public.game_sessions(saved_until) where saved_until is not null;
drop policy if exists "Story lifecycle visibility" on public.adventure_sessions;
create policy "Story lifecycle visibility" on public.adventure_sessions as restrictive for select to authenticated
  using (ended or last_activity_at > clock_timestamp()-interval '2 hours');
drop policy if exists "Game lifecycle visibility" on public.game_sessions;
create policy "Game lifecycle visibility" on public.game_sessions as restrictive for select to authenticated
  using (ended or saved_until > clock_timestamp() or (saved_until is null and expires_at > clock_timestamp()));

create or replace function public.lock_player_connection(p_token text,p_connection text,p_claim boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare player public.adventure_participants%rowtype; v_connection_hash text; v_now timestamptz;
begin
  if coalesce(p_token,'') !~ '^[a-fA-F0-9]{64}$' or coalesce(p_connection,'') !~ '^[a-fA-F0-9]{64}$'
      or p_claim is null then raise exception 'Invalid player connection'; end if;
  v_connection_hash := encode(extensions.digest(p_connection,'sha256'),'hex');
  select * into player from public.adventure_participants where child_token_hash=encode(extensions.digest(p_token,'sha256'),'hex') for update;
  if not found then raise exception 'Story link not found'; end if;
  if not exists(select 1 from public.adventure_sessions where id=player.session_id and not ended_by_parent
      and not completed_by_players and last_activity_at > clock_timestamp()-interval '2 hours') then
    raise exception 'Adventure has ended or expired';
  end if;
  v_now := clock_timestamp();
  if player.revoked_connection_hash=v_connection_hash then raise exception 'Player connection released'; end if;
  if player.connection_hash is distinct from v_connection_hash and (not p_claim or player.connection_expires_at > v_now) then
    raise exception 'Player link already in use';
  end if;
  if not p_claim and (player.connection_expires_at is null or player.connection_expires_at<=v_now) then
    raise exception 'Player connection expired';
  end if;
  update public.adventure_participants set connection_hash=v_connection_hash,connection_expires_at=v_now+interval '2 minutes',
    last_seen_at=v_now where id=player.id;
  return player.id;
end;
$$;

create or replace function public.parent_create_join_code(
  p_session_id uuid,p_slot integer,p_token_hash text,p_code_hash text,p_encrypted_token text,p_token_iv text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_player uuid; v_expiry timestamptz;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_code_hash,'') !~ '^[a-f0-9]{64}$'
    or coalesce(p_encrypted_token,'') !~ '^[a-f0-9]{160}$' or coalesce(p_token_iv,'') !~ '^[a-f0-9]{24}$' then
    raise exception 'Invalid join code';
  end if;
  select p.id into v_player from public.adventure_sessions s join public.adventure_participants p on p.session_id=s.id
    where s.id=p_session_id and s.parent_id=auth.uid() and not s.ended and not s.ended_by_parent
      and s.last_activity_at > clock_timestamp()-interval '2 hours'
      and p.slot=p_slot and p.child_token_hash=p_token_hash for update of s,p;
  if not found then raise exception 'Active player not found'; end if;
  update public.adventure_sessions set last_activity_at=clock_timestamp() where id=p_session_id
    returning last_activity_at+interval '2 hours' into v_expiry;
  insert into public.adventure_join_codes(participant_id,code_hash,encrypted_token,token_iv,expires_at)
    values(v_player,p_code_hash,p_encrypted_token,p_token_iv,'infinity')
    on conflict(participant_id) do update set code_hash=excluded.code_hash,encrypted_token=excluded.encrypted_token,
      token_iv=excluded.token_iv,expires_at=excluded.expires_at;
  return jsonb_build_object('expires_at',v_expiry);
end;
$$;

create or replace function public.game_create_join_code(
  p_session_id uuid,p_slot integer,p_token_hash text,p_code_hash text,p_encrypted_token text,p_token_iv text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_player uuid; v_expiry timestamptz;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_code_hash,'') !~ '^[a-f0-9]{64}$'
    or coalesce(p_encrypted_token,'') !~ '^[a-f0-9]{160}$' or coalesce(p_token_iv,'') !~ '^[a-f0-9]{24}$' then
    raise exception 'Invalid join code';
  end if;
  select p.id,s.expires_at into v_player,v_expiry from public.game_sessions s join public.game_players p on p.session_id=s.id
    where s.id=p_session_id and s.parent_id=auth.uid() and not s.ended and s.saved_until is null
      and s.state->>'phase' not in ('setup','finished') and s.expires_at > clock_timestamp()
      and p.slot=p_slot and p.token_hash=p_token_hash for update of s,p;
  if not found then raise exception 'Active player not found'; end if;
  perform public.game_host_activity(p_session_id);
  select expires_at into v_expiry from public.game_sessions where id=p_session_id;
  insert into public.game_join_codes(player_id,code_hash,encrypted_token,token_iv,expires_at)
    values(v_player,p_code_hash,p_encrypted_token,p_token_iv,'infinity')
    on conflict(player_id) do update set code_hash=excluded.code_hash,encrypted_token=excluded.encrypted_token,
      token_iv=excluded.token_iv,expires_at=excluded.expires_at;
  return jsonb_build_object('expires_at',v_expiry);
end;
$$;

create or replace function public.redeem_adventure_join_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_limit public.adventure_join_attempt_limit%rowtype; v_now timestamptz; v_token text; v_iv text; v_session uuid;
begin
  insert into public.adventure_join_attempt_limit(id,window_started_at,attempts)
    values(true,clock_timestamp(),0) on conflict(id) do nothing;
  select * into v_limit from public.adventure_join_attempt_limit where id=true for update;
  v_now := clock_timestamp();
  if v_limit.window_started_at<=v_now-interval '1 minute' then
    update public.adventure_join_attempt_limit set window_started_at=v_now,attempts=1 where id=true;
  elsif v_limit.attempts>=60 then return jsonb_build_object('status','busy');
  else update public.adventure_join_attempt_limit set attempts=attempts+1 where id=true;
  end if;
  if coalesce(p_code,'') !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$' then return jsonb_build_object('status','invalid'); end if;
  delete from public.adventure_join_codes c using public.adventure_participants p,public.adventure_sessions s
    where c.participant_id=p.id and p.session_id=s.id and c.code_hash=encode(extensions.digest(p_code,'sha256'),'hex')
      and c.expires_at>clock_timestamp() and not s.ended and not s.ended_by_parent
      and s.last_activity_at>clock_timestamp()-interval '2 hours'
    returning c.encrypted_token,c.token_iv,s.id into v_token,v_iv,v_session;
  if not found then return jsonb_build_object('status','invalid'); end if;
  update public.adventure_sessions set last_activity_at=clock_timestamp() where id=v_session;
  return jsonb_build_object('status','ok','encrypted_token',v_token,'token_iv',v_iv);
end;
$$;

create or replace function public.redeem_game_join_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_limit public.game_join_attempt_limit%rowtype; v_now timestamptz;
  v_token text; v_iv text; v_session uuid;
begin
  insert into public.game_join_attempt_limit(id,window_started_at,attempts)
    values(true,clock_timestamp(),0) on conflict(id) do nothing;
  select * into v_limit from public.game_join_attempt_limit where id=true for update;
  v_now := clock_timestamp();
  if v_limit.window_started_at<=v_now-interval '1 minute' then
    update public.game_join_attempt_limit set window_started_at=v_now,attempts=1 where id=true;
  elsif v_limit.attempts>=60 then return jsonb_build_object('status','busy');
  else update public.game_join_attempt_limit set attempts=attempts+1 where id=true;
  end if;
  if coalesce(p_code,'') !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$' then return jsonb_build_object('status','invalid'); end if;
  delete from public.game_join_codes c using public.game_players p,public.game_sessions s
    where c.player_id=p.id and p.session_id=s.id and c.code_hash=encode(extensions.digest(p_code,'sha256'),'hex')
      and c.expires_at>clock_timestamp() and not s.ended and s.saved_until is null
      and s.expires_at>clock_timestamp() and s.state->>'phase' not in ('setup','finished')
    returning c.encrypted_token,c.token_iv,s.id into v_token,v_iv,v_session;
  if not found then return jsonb_build_object('status','invalid'); end if;
  v_now := clock_timestamp();
  update public.game_sessions set last_activity_at=v_now,expires_at=v_now+interval '5 hours'
    where id=v_session and not ended and saved_until is null and expires_at>clock_timestamp();
  if not found then return jsonb_build_object('status','invalid'); end if;
  return jsonb_build_object('status','ok','encrypted_token',v_token,'token_iv',v_iv);
end;
$$;

create or replace function public.redeem_storybridge_join_code(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_limit public.game_join_attempt_limit%rowtype; v_now timestamptz;
  v_story_player uuid; v_story_session uuid; v_story_token text; v_story_iv text;
  v_game_player uuid; v_game_session uuid; v_game_token text; v_game_iv text; v_hash text;
begin
  insert into public.game_join_attempt_limit(id,window_started_at,attempts)
    values(true,clock_timestamp(),0) on conflict(id) do nothing;
  select * into v_limit from public.game_join_attempt_limit where id=true for update;
  v_now := clock_timestamp();
  if v_limit.window_started_at<=v_now-interval '1 minute' then
    update public.game_join_attempt_limit set window_started_at=v_now,attempts=1 where id=true;
  elsif v_limit.attempts>=60 then return jsonb_build_object('status','busy');
  else update public.game_join_attempt_limit set attempts=attempts+1 where id=true;
  end if;
  if coalesce(p_code,'') !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$' then return jsonb_build_object('status','invalid'); end if;
  v_hash := encode(extensions.digest(p_code,'sha256'),'hex');
  select c.participant_id,s.id,c.encrypted_token,c.token_iv into v_story_player,v_story_session,v_story_token,v_story_iv
    from public.adventure_join_codes c join public.adventure_participants p on p.id=c.participant_id
    join public.adventure_sessions s on s.id=p.session_id where c.code_hash=v_hash and c.expires_at>clock_timestamp()
      and not s.ended and not s.ended_by_parent and s.last_activity_at>clock_timestamp()-interval '2 hours' for update of c;
  select c.player_id,s.id,c.encrypted_token,c.token_iv into v_game_player,v_game_session,v_game_token,v_game_iv
    from public.game_join_codes c join public.game_players p on p.id=c.player_id
    join public.game_sessions s on s.id=p.session_id where c.code_hash=v_hash and c.expires_at>clock_timestamp()
      and not s.ended and s.saved_until is null and s.expires_at>clock_timestamp()
      and s.state->>'phase' not in ('setup','finished') for update of c;
  if v_story_player is not null and v_game_player is not null then return jsonb_build_object('status','ambiguous');
  elsif v_story_player is not null then
    delete from public.adventure_join_codes where participant_id=v_story_player;
    update public.adventure_sessions set last_activity_at=clock_timestamp() where id=v_story_session;
    return jsonb_build_object('status','ok','mode','story','encrypted_token',v_story_token,'token_iv',v_story_iv);
  elsif v_game_player is not null then
    delete from public.game_join_codes where player_id=v_game_player;
    v_now := clock_timestamp();
    update public.game_sessions set last_activity_at=v_now,expires_at=v_now+interval '5 hours'
      where id=v_game_session and not ended and saved_until is null and expires_at>clock_timestamp();
    if not found then return jsonb_build_object('status','invalid'); end if;
    return jsonb_build_object('status','ok','mode','game','encrypted_token',v_game_token,'token_iv',v_game_iv);
  end if;
  return jsonb_build_object('status','invalid');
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
  if jsonb_typeof(v_state->'challenge')='object' then v_state:=jsonb_set(v_state,'{challenge}',(v_state->'challenge')-'correctIndex'); end if;
  return jsonb_build_object('id',v_game.id,'revision',v_game.revision,'slot',v_player.slot,'state',v_state);
end;
$$;

update public.adventure_join_codes c set expires_at='infinity'
  from public.adventure_participants p,public.adventure_sessions s
  where c.participant_id=p.id and p.session_id=s.id and c.expires_at>clock_timestamp()
    and not s.ended and s.last_activity_at>clock_timestamp()-interval '2 hours';
update public.game_join_codes c set expires_at='infinity'
  from public.game_players p,public.game_sessions s
  where c.player_id=p.id and p.session_id=s.id and c.expires_at>clock_timestamp()
    and not s.ended and s.saved_until is null and s.expires_at>clock_timestamp();

create or replace function public.game_create(
  p_board_size integer,p_players jsonb,p_card_stones integer[],p_session_id uuid default gen_random_uuid()
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_old_id uuid; v_entry jsonb; v_index integer:=0; v_players jsonb:='[]'::jsonb; v_name text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  if p_session_id is null or p_board_size is null or p_board_size not in (20,30,40,50)
    or jsonb_typeof(p_players) is distinct from 'array' or p_card_stones is null or cardinality(p_card_stones)=0
    or array_ndims(p_card_stones)<>1 then raise exception 'Invalid game setup'; end if;
  if jsonb_array_length(p_players) not between 2 and 10 then raise exception 'Invalid game setup'; end if;
  if exists(select 1 from unnest(p_card_stones) s where s is null or s<1 or s>=p_board_size)
    or cardinality(p_card_stones)<>(select count(distinct s) from unnest(p_card_stones) s) then
    raise exception 'Invalid card stones';
  end if;
  for v_entry in select value from jsonb_array_elements(p_players) loop
    v_name:=btrim(v_entry->>'name');
    if jsonb_typeof(v_entry) is distinct from 'object' or v_name is null or char_length(v_name) not between 1 and 32
      or coalesce(v_entry->>'token_hash','') !~ '^[a-f0-9]{64}$' then raise exception 'Invalid player'; end if;
    v_players:=v_players||jsonb_build_array(jsonb_build_object('name',v_name,'position',0,'points',0));
  end loop;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:'||auth.uid()::text,0));
  for v_old_id in select id from public.game_sessions where parent_id=auth.uid() and not ended and saved_until is null order by id loop
    perform public.game_end(v_old_id);
  end loop;
  insert into public.game_sessions(id,parent_id,state) values(p_session_id,auth.uid(),jsonb_build_object(
    'boardSize',p_board_size,'cardStones',to_jsonb(p_card_stones),'players',v_players,'turn',0,'phase','setup',
    'boostUsed',false,'challenge',null,'winner',null,'lastEvent','The Game Master is preparing the board.'));
  for v_entry in select value from jsonb_array_elements(p_players) loop
    insert into public.game_players(session_id,slot,token_hash) values(p_session_id,v_index,v_entry->>'token_hash');
    v_index:=v_index+1;
  end loop;
  return p_session_id;
end;
$$;

create or replace function public.game_create_long_configured(
  p_board_size integer,p_players jsonb,p_card_stones integer[],p_challenge_stones integer[],
  p_session_id uuid,p_audience text,p_difficulty text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_old_id uuid; v_entry jsonb; v_index integer:=0; v_players jsonb:='[]'::jsonb; v_name text;
begin
  if auth.uid() is null or public.host_is_banned(auth.uid()) then raise exception 'Game Master access unavailable'; end if;
  if p_session_id is null or p_board_size is null or p_board_size not in (100,150,200)
    or p_audience is null or p_audience not in ('children','adult') or p_difficulty is null or p_difficulty not in ('easy','medium','hard')
    or jsonb_typeof(p_players) is distinct from 'array' or p_card_stones is null or p_challenge_stones is null
    or array_ndims(p_card_stones) is distinct from 1 or array_ndims(p_challenge_stones) is distinct from 1
    or cardinality(p_card_stones)<6 or cardinality(p_challenge_stones)<6
    or cardinality(p_card_stones)+cardinality(p_challenge_stones)>=p_board_size then raise exception 'Invalid game setup'; end if;
  if jsonb_array_length(p_players) not between 2 and 10
    or exists(select 1 from unnest(p_card_stones||p_challenge_stones) s where s is null or s<1 or s>=p_board_size)
    or cardinality(p_card_stones||p_challenge_stones)<>(select count(distinct s) from unnest(p_card_stones||p_challenge_stones) s) then
    raise exception 'Invalid player or special stones';
  end if;
  for v_entry in select value from jsonb_array_elements(p_players) loop
    v_name:=btrim(v_entry->>'name');
    if jsonb_typeof(v_entry) is distinct from 'object' or v_name is null or char_length(v_name) not between 1 and 32
      or coalesce(v_entry->>'token_hash','') !~ '^[a-f0-9]{64}$'
      or (p_audience='children' and coalesce(v_entry->>'appearance','') not in ('girl','boy'))
      or (p_audience='adult' and coalesce(v_entry->>'appearance','') not in ('woman','man')) then raise exception 'Invalid player'; end if;
    v_players:=v_players||jsonb_build_array(jsonb_build_object('name',v_name,'appearance',v_entry->>'appearance','position',0,'points',0));
  end loop;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('storybridge.game:'||auth.uid()::text,0));
  for v_old_id in select id from public.game_sessions where parent_id=auth.uid() and not ended and saved_until is null order by id loop
    perform public.game_end(v_old_id);
  end loop;
  insert into public.game_sessions(id,parent_id,state) values(p_session_id,auth.uid(),jsonb_build_object(
    'boardSize',p_board_size,'cardStones',to_jsonb(p_card_stones),'challengeStones',to_jsonb(p_challenge_stones),
    'audience',p_audience,'difficulty',p_difficulty,'players',v_players,'turn',0,'phase','setup','boostUsed',false,
    'challenge',null,'winner',null,'lastEvent','The Game Master is preparing the board.'));
  for v_entry in select value from jsonb_array_elements(p_players) loop
    insert into public.game_players(session_id,slot,token_hash) values(p_session_id,v_index,v_entry->>'token_hash');
    v_index:=v_index+1;
  end loop;
  return p_session_id;
end;
$$;

commit;
