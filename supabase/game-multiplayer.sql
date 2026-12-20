-- Game Mode is separate from Story Mode. Requires join-codes.sql and moderation.sql.
-- Do not deploy until the Game Mode host, player and turn services are available.

create table if not exists public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references auth.users(id) on delete cascade,
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  cards jsonb not null default '[]'::jsonb check (jsonb_typeof(cards) = 'array'),
  revision bigint not null default 0 check (revision >= 0),
  ended boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '24 hours')
);

create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.game_sessions(id) on delete cascade,
  slot integer not null check (slot between 0 and 9),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  connection_hash text,
  connection_expires_at timestamptz,
  revoked_connection_hash text,
  unique (session_id, slot)
);

create table if not exists public.game_join_codes (
  player_id uuid primary key references public.game_players(id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  encrypted_token text not null check (encrypted_token ~ '^[a-f0-9]{160}$'),
  token_iv text not null check (token_iv ~ '^[a-f0-9]{24}$'),
  expires_at timestamptz not null
);

create table if not exists public.game_join_attempt_limit (
  id boolean primary key default true check (id),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts >= 0)
);

create table if not exists public.game_assets (
  session_id uuid primary key references public.game_sessions(id) on delete cascade,
  map_image bytea not null check (octet_length(map_image) between 4 and 2097152),
  stone_image bytea not null check (octet_length(stone_image) between 4 and 1048576)
);

create table if not exists public.game_generation_jobs (
  session_id uuid primary key references public.game_sessions(id) on delete cascade,
  generation_id uuid not null,
  expires_at timestamptz not null
);

create table if not exists public.game_generation_limits (
  parent_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  attempts integer not null check (attempts >= 0)
);

alter table public.game_sessions enable row level security;
alter table public.game_players enable row level security;
alter table public.game_join_codes enable row level security;
alter table public.game_join_attempt_limit enable row level security;
alter table public.game_assets enable row level security;
alter table public.game_generation_jobs enable row level security;
alter table public.game_generation_limits enable row level security;
revoke all on public.game_sessions, public.game_players, public.game_join_codes, public.game_join_attempt_limit from public, anon, authenticated;
revoke all on public.game_assets, public.game_generation_jobs, public.game_generation_limits from public, anon, authenticated;
grant select on public.game_sessions to authenticated;
grant all on public.game_sessions, public.game_players, public.game_join_codes to service_role;

drop policy if exists "Game Masters read their games" on public.game_sessions;
create policy "Game Masters read their games" on public.game_sessions for select to authenticated
  using (parent_id = auth.uid());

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

create or replace function public.game_create_join_code(
  p_session_id uuid, p_slot integer, p_token_hash text,
  p_code_hash text, p_encrypted_token text, p_token_iv text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player uuid;
  v_expiry timestamptz;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if coalesce(p_token_hash, '') !~ '^[a-f0-9]{64}$'
     or coalesce(p_code_hash, '') !~ '^[a-f0-9]{64}$'
     or coalesce(p_encrypted_token, '') !~ '^[a-f0-9]{160}$'
     or coalesce(p_token_iv, '') !~ '^[a-f0-9]{24}$' then
    raise exception 'Invalid join code';
  end if;
  select p.id, s.expires_at into v_player, v_expiry
    from public.game_sessions as s join public.game_players as p on p.session_id = s.id
    where s.id = p_session_id and s.parent_id = auth.uid() and not s.ended
      and s.state->>'phase' not in ('setup', 'finished')
      and s.expires_at > clock_timestamp() and p.slot = p_slot and p.token_hash = p_token_hash
    for update of s, p;
  if not found then raise exception 'Active player not found'; end if;
  insert into public.game_join_codes(player_id, code_hash, encrypted_token, token_iv, expires_at)
    values (v_player, p_code_hash, p_encrypted_token, p_token_iv, v_expiry)
    on conflict (player_id) do update set
      code_hash = excluded.code_hash, encrypted_token = excluded.encrypted_token,
      token_iv = excluded.token_iv, expires_at = excluded.expires_at;
  return jsonb_build_object('expires_at', v_expiry);
end;
$$;

create or replace function public.game_expire_join_codes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.game_join_codes as c using public.game_players as p
    where c.player_id = p.id and p.session_id = new.id;
  return new;
end;
$$;

revoke all on function public.game_expire_join_codes() from public, anon, authenticated;
drop trigger if exists game_close_join_codes on public.game_sessions;
create trigger game_close_join_codes
after update of state, ended on public.game_sessions
for each row when (new.ended or new.state->>'phase' = 'finished')
execute function public.game_expire_join_codes();

create or replace function public.redeem_game_join_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit public.game_join_attempt_limit%rowtype;
  v_now timestamptz;
  v_token text;
  v_iv text;
begin
  insert into public.game_join_attempt_limit(id, window_started_at, attempts)
    values (true, clock_timestamp(), 0) on conflict (id) do nothing;
  select * into v_limit from public.game_join_attempt_limit where id = true for update;
  v_now := clock_timestamp();
  if v_limit.window_started_at <= v_now - interval '1 minute' then
    update public.game_join_attempt_limit set window_started_at = v_now, attempts = 1 where id = true;
  elsif v_limit.attempts >= 60 then
    return jsonb_build_object('status', 'busy');
  else
    update public.game_join_attempt_limit set attempts = attempts + 1 where id = true;
  end if;
  if coalesce(p_code, '') !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  delete from public.game_join_codes as c using public.game_players as p, public.game_sessions as s
    where c.player_id = p.id and p.session_id = s.id
      and c.code_hash = encode(extensions.digest(p_code, 'sha256'), 'hex')
      and c.expires_at > clock_timestamp() and not s.ended and s.expires_at > clock_timestamp()
    returning c.encrypted_token, c.token_iv into v_token, v_iv;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  return jsonb_build_object('status', 'ok', 'encrypted_token', v_token, 'token_iv', v_iv);
end;
$$;

create or replace function public.game_player_snapshot(p_token text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_player public.game_players%rowtype;
  v_game public.game_sessions%rowtype;
  v_connection_hash text;
  v_now timestamptz;
  v_state jsonb;
begin
  if coalesce(p_token, '') !~ '^[a-fA-F0-9]{64}$'
     or coalesce(p_connection, '') !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid player connection';
  end if;
  v_connection_hash := encode(extensions.digest(p_connection, 'sha256'), 'hex');
  select * into v_player from public.game_players
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') for update;
  if not found then raise exception 'Game link not found'; end if;
  select * into v_game from public.game_sessions where id = v_player.session_id;
  v_now := clock_timestamp();
  if not found or v_game.ended or v_game.expires_at <= v_now then raise exception 'Game has ended'; end if;
  if v_game.state->>'phase' = 'setup' then raise exception 'Game is not ready'; end if;
  if v_player.revoked_connection_hash = v_connection_hash then raise exception 'Player connection released'; end if;
  if v_player.connection_hash is distinct from v_connection_hash and v_player.connection_expires_at > v_now then
    raise exception 'Player link already in use';
  end if;
  update public.game_players set connection_hash = v_connection_hash,
    connection_expires_at = v_now + interval '2 minutes' where id = v_player.id;
  v_state := v_game.state;
  if jsonb_typeof(v_state->'challenge') = 'object' then
    v_state := jsonb_set(v_state, '{challenge}', (v_state->'challenge') - 'correctIndex');
  end if;
  return jsonb_build_object('id', v_game.id, 'revision', v_game.revision, 'slot', v_player.slot, 'state', v_state);
end;
$$;

create or replace function public.redeem_storybridge_join_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit public.game_join_attempt_limit%rowtype;
  v_now timestamptz;
  v_story_player uuid;
  v_story_token text;
  v_story_iv text;
  v_game_player uuid;
  v_game_token text;
  v_game_iv text;
  v_hash text;
begin
  insert into public.game_join_attempt_limit(id, window_started_at, attempts)
    values (true, clock_timestamp(), 0) on conflict (id) do nothing;
  select * into v_limit from public.game_join_attempt_limit where id = true for update;
  v_now := clock_timestamp();
  if v_limit.window_started_at <= v_now - interval '1 minute' then
    update public.game_join_attempt_limit set window_started_at = v_now, attempts = 1 where id = true;
  elsif v_limit.attempts >= 60 then
    return jsonb_build_object('status', 'busy');
  else
    update public.game_join_attempt_limit set attempts = attempts + 1 where id = true;
  end if;
  if coalesce(p_code, '') !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  v_hash := encode(extensions.digest(p_code, 'sha256'), 'hex');
  select c.participant_id, c.encrypted_token, c.token_iv
    into v_story_player, v_story_token, v_story_iv
    from public.adventure_join_codes as c
    join public.adventure_participants as p on p.id = c.participant_id
    join public.adventure_sessions as s on s.id = p.session_id
    where c.code_hash = v_hash and c.expires_at > clock_timestamp()
      and not s.ended and not s.ended_by_parent
    for update of c;
  select c.player_id, c.encrypted_token, c.token_iv
    into v_game_player, v_game_token, v_game_iv
    from public.game_join_codes as c
    join public.game_players as p on p.id = c.player_id
    join public.game_sessions as s on s.id = p.session_id
    where c.code_hash = v_hash and c.expires_at > clock_timestamp()
      and not s.ended and s.expires_at > clock_timestamp()
    for update of c;
  if v_story_player is not null and v_game_player is not null then
    return jsonb_build_object('status', 'ambiguous');
  elsif v_story_player is not null then
    delete from public.adventure_join_codes where participant_id = v_story_player;
    return jsonb_build_object('status', 'ok', 'mode', 'story',
                              'encrypted_token', v_story_token, 'token_iv', v_story_iv);
  elsif v_game_player is not null then
    delete from public.game_join_codes where player_id = v_game_player;
    return jsonb_build_object('status', 'ok', 'mode', 'game',
                              'encrypted_token', v_game_token, 'token_iv', v_game_iv);
  end if;
  return jsonb_build_object('status', 'invalid');
end;
$$;

create or replace function public.game_turn_context(p_token text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if coalesce(p_token, '') !~ '^[a-fA-F0-9]{64}$'
     or coalesce(p_connection, '') !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid player connection';
  end if;
  select jsonb_build_object('id', s.id, 'revision', s.revision, 'state', s.state,
                           'cards', s.cards, 'slot', p.slot)
    into v_result
    from public.game_players as p join public.game_sessions as s on s.id = p.session_id
    where p.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and p.connection_hash = encode(extensions.digest(p_connection, 'sha256'), 'hex')
      and p.connection_expires_at > clock_timestamp()
      and p.revoked_connection_hash is distinct from p.connection_hash
      and not s.ended and s.expires_at > clock_timestamp() and s.state->>'phase' <> 'setup';
  if v_result is null then raise exception 'Player connection unavailable'; end if;
  return v_result;
end;
$$;

create or replace function public.game_commit_turn(
  p_session_id uuid, p_token text, p_connection text, p_revision bigint, p_state jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revision bigint;
begin
  if coalesce(p_token, '') !~ '^[a-fA-F0-9]{64}$'
     or coalesce(p_connection, '') !~ '^[a-fA-F0-9]{64}$'
     or p_revision is null or p_revision < 0
     or jsonb_typeof(p_state) is distinct from 'object' then
    raise exception 'Invalid game update';
  end if;
  perform 1 from public.game_players as p
    where p.session_id = p_session_id
      and p.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and p.connection_hash = encode(extensions.digest(p_connection, 'sha256'), 'hex')
      and p.connection_expires_at > clock_timestamp()
      and p.revoked_connection_hash is distinct from p.connection_hash
    for update;
  if not found then raise exception 'Player connection unavailable'; end if;
  update public.game_sessions as s set state = p_state, revision = s.revision + 1
    where s.id = p_session_id and s.revision = p_revision and not s.ended
      and s.expires_at > clock_timestamp()
      and exists (select 1 from public.game_players as p
                  where p.session_id = s.id
                    and p.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
                    and p.connection_hash = encode(extensions.digest(p_connection, 'sha256'), 'hex')
                    and p.connection_expires_at > clock_timestamp()
                    and p.revoked_connection_hash is distinct from p.connection_hash)
    returning revision into v_revision;
  if not found then raise exception 'Game changed or player connection expired'; end if;
  return v_revision;
end;
$$;

create or replace function public.game_release_player_connection(p_session_id uuid, p_slot integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  update public.game_players as p
    set revoked_connection_hash = coalesce(p.connection_hash, p.revoked_connection_hash),
        connection_hash = null, connection_expires_at = null
    where p.session_id = p_session_id and p.slot = p_slot
      and exists (select 1 from public.game_sessions as s
                  where s.id = p.session_id and s.parent_id = auth.uid()
                    and not s.ended and s.expires_at > clock_timestamp());
  if not found then raise exception 'Active player not found'; end if;
end;
$$;

create or replace function public.game_claim_generation(p_session_id uuid, p_parent_id uuid, p_generation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_limit public.game_generation_limits%rowtype;
begin
  if p_parent_id is null or p_generation_id is null or public.host_is_banned(p_parent_id) then
    raise exception 'Game Master access unavailable';
  end if;
  perform 1 from public.game_sessions as s
    where s.id = p_session_id and s.parent_id = p_parent_id and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup' for update;
  if not found then raise exception 'Game is not available for preparation'; end if;
  v_now := clock_timestamp();
  if exists (select 1 from public.game_generation_jobs
             where session_id = p_session_id and expires_at > v_now) then
    raise exception 'Game preparation is already in progress';
  end if;
  insert into public.game_generation_limits(parent_id, window_started_at, attempts)
    values (p_parent_id, v_now, 0) on conflict (parent_id) do nothing;
  select * into v_limit from public.game_generation_limits where parent_id = p_parent_id for update;
  if v_limit.window_started_at <= v_now - interval '1 hour' then
    update public.game_generation_limits set window_started_at = v_now, attempts = 1 where parent_id = p_parent_id;
  elsif v_limit.attempts >= 6 then
    raise exception 'Game preparation limit reached; wait before trying again';
  else
    update public.game_generation_limits set attempts = attempts + 1 where parent_id = p_parent_id;
  end if;
  insert into public.game_generation_jobs(session_id, generation_id, expires_at)
    values (p_session_id, p_generation_id, v_now + interval '10 minutes')
    on conflict (session_id) do update set generation_id = excluded.generation_id, expires_at = excluded.expires_at;
end;
$$;

create or replace function public.game_store_generated(
  p_session_id uuid, p_parent_id uuid, p_generation_id uuid, p_theme jsonb, p_cards jsonb,
  p_map_base64 text, p_stone_base64 text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_image bytea;
  v_stone bytea;
begin
  if jsonb_typeof(p_theme) is distinct from 'object'
     or coalesce(p_theme->>'title', '') = '' or char_length(p_theme->>'title') > 80
     or coalesce(p_theme->>'stone', '') not in ('leaf', 'shell', 'gem', 'star', 'gear', 'pebble')
     or coalesce(p_theme->>'palette', '') not in ('forest', 'ocean', 'cosmic', 'sunset', 'royal')
     or jsonb_typeof(p_cards) is distinct from 'array'
     or coalesce(char_length(p_map_base64), 0) not between 8 and 2796204
     or coalesce(char_length(p_stone_base64), 0) not between 8 and 1398104 then
    raise exception 'Invalid generated game';
  end if;
  if jsonb_array_length(p_cards) not between 6 and 20 then raise exception 'Invalid generated cards'; end if;
  v_image := decode(p_map_base64, 'base64');
  v_stone := decode(p_stone_base64, 'base64');
  if octet_length(v_image) not between 4 and 2097152 or encode(substring(v_image from 1 for 3), 'hex') <> 'ffd8ff'
     or octet_length(v_stone) not between 4 and 1048576 or encode(substring(v_stone from 1 for 3), 'hex') <> 'ffd8ff' then
    raise exception 'Invalid game images';
  end if;
  perform 1 from public.game_sessions as s join public.game_generation_jobs as j on j.session_id = s.id
    where s.id = p_session_id and s.parent_id = p_parent_id and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup'
      and j.generation_id = p_generation_id and j.expires_at > clock_timestamp()
    for update of s, j;
  if not found then raise exception 'Game preparation expired or was cancelled'; end if;
  insert into public.game_assets(session_id, map_image, stone_image) values (p_session_id, v_image, v_stone)
    on conflict (session_id) do update set map_image = excluded.map_image, stone_image = excluded.stone_image;
  update public.game_sessions set cards = p_cards, state = jsonb_set(state, '{theme}',
    jsonb_build_object('title', p_theme->>'title', 'stone', p_theme->>'stone',
                       'palette', p_theme->>'palette', 'mapVersion', p_generation_id::text), true),
    revision = revision + 1
    where id = p_session_id;
  delete from public.game_generation_jobs where session_id = p_session_id and generation_id = p_generation_id;
end;
$$;

create or replace function public.game_release_generation(p_session_id uuid, p_generation_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.game_generation_jobs where session_id = p_session_id and generation_id = p_generation_id;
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
  update public.game_sessions as s
    set state = jsonb_set(jsonb_set(s.state, '{phase}', '"roll"'::jsonb), '{lastEvent}', '"The game is ready."'::jsonb),
        revision = s.revision + 1
    where s.id = p_session_id and s.parent_id = auth.uid() and not s.ended
      and s.expires_at > clock_timestamp() and s.state->>'phase' = 'setup'
      and jsonb_typeof(s.state->'theme') = 'object' and jsonb_array_length(s.cards) >= 6
      and exists (select 1 from public.game_assets as a where a.session_id = s.id);
  if not found then raise exception 'Prepare and review the game before starting'; end if;
end;
$$;

create or replace function public.game_host_skip_turn(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_game public.game_sessions%rowtype;
  v_turn integer;
  v_count integer;
  v_name text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  select * into v_game from public.game_sessions
    where id = p_session_id and parent_id = auth.uid() and not ended
      and expires_at > clock_timestamp() for update;
  if not found or v_game.state->>'phase' not in ('roll', 'challenge') then
    raise exception 'Game turn is not available';
  end if;
  v_turn := (v_game.state->>'turn')::integer;
  v_count := jsonb_array_length(v_game.state->'players');
  v_name := v_game.state->'players'->v_turn->>'name';
  update public.game_sessions set state = state || jsonb_build_object(
    'turn', (v_turn + 1) % v_count, 'phase', 'roll', 'challenge', null,
    'boostUsed', false, 'lastEvent', 'The Game Master skipped ' || v_name || '''s turn.'),
    revision = revision + 1 where id = p_session_id;
end;
$$;

create or replace function public.game_host_art(p_session_id uuid, p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_map text;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if p_kind not in ('map', 'stone') or p_kind is null then raise exception 'Invalid game art'; end if;
  select encode(case when p_kind = 'map' then a.map_image else a.stone_image end, 'base64') into v_map
    from public.game_assets as a join public.game_sessions as s on s.id = a.session_id
    where s.id = p_session_id and s.parent_id = auth.uid() and not s.ended and s.expires_at > clock_timestamp();
  if v_map is null then raise exception 'Game map is not available'; end if;
  return v_map;
end;
$$;

create or replace function public.game_player_art(p_token text, p_connection text, p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_snapshot jsonb;
  v_map text;
begin
  if p_kind not in ('map', 'stone') or p_kind is null then raise exception 'Invalid game art'; end if;
  v_snapshot := public.game_player_snapshot(p_token, p_connection);
  select encode(case when p_kind = 'map' then a.map_image else a.stone_image end, 'base64') into v_map
    from public.game_assets as a where a.session_id = (v_snapshot->>'id')::uuid;
  if v_map is null then raise exception 'Game map is not available'; end if;
  return v_map;
end;
$$;

create or replace function public.game_end(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  perform 1 from public.game_players as p join public.game_sessions as s on s.id = p.session_id
    where p.session_id = p_session_id and s.parent_id = auth.uid() and not s.ended
    order by p.slot for update of p;
  update public.game_sessions set ended = true, state = '{}'::jsonb, cards = '[]'::jsonb, revision = revision + 1
    where id = p_session_id and parent_id = auth.uid() and not ended;
  if not found then raise exception 'Active game not found'; end if;
  delete from public.game_players where session_id = p_session_id;
  delete from public.game_assets where session_id = p_session_id;
  delete from public.game_generation_jobs where session_id = p_session_id;
end;
$$;

create or replace function public.purge_expired_games()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.game_sessions where ended or expires_at <= clock_timestamp();
$$;

revoke all on function public.game_create(integer, jsonb, integer[], uuid) from public, anon, authenticated;
revoke all on function public.game_create_join_code(uuid, integer, text, text, text, text) from public, anon, authenticated;
revoke all on function public.redeem_game_join_code(text) from public, anon, authenticated;
revoke all on function public.game_player_snapshot(text, text) from public, anon, authenticated;
revoke all on function public.redeem_storybridge_join_code(text) from public, anon, authenticated;
revoke all on function public.game_turn_context(text, text) from public, anon, authenticated;
revoke all on function public.game_commit_turn(uuid, text, text, bigint, jsonb) from public, anon, authenticated;
revoke all on function public.game_release_player_connection(uuid, integer) from public, anon, authenticated;
revoke all on function public.game_claim_generation(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.game_store_generated(uuid, uuid, uuid, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function public.game_release_generation(uuid, uuid) from public, anon, authenticated;
revoke all on function public.game_start(uuid) from public, anon, authenticated;
revoke all on function public.game_host_skip_turn(uuid) from public, anon, authenticated;
revoke all on function public.game_host_art(uuid, text) from public, anon, authenticated;
revoke all on function public.game_player_art(text, text, text) from public, anon, authenticated;
revoke all on function public.game_end(uuid) from public, anon, authenticated;
revoke all on function public.purge_expired_games() from public, anon, authenticated;
grant execute on function public.game_create(integer, jsonb, integer[], uuid) to authenticated;
grant execute on function public.game_create_join_code(uuid, integer, text, text, text, text) to authenticated;
grant execute on function public.redeem_game_join_code(text) to anon, authenticated;
grant execute on function public.game_player_snapshot(text, text) to anon, authenticated;
grant execute on function public.redeem_storybridge_join_code(text) to anon, authenticated;
grant execute on function public.game_turn_context(text, text) to service_role;
grant execute on function public.game_commit_turn(uuid, text, text, bigint, jsonb) to service_role;
grant execute on function public.game_release_player_connection(uuid, integer) to authenticated;
grant execute on function public.game_claim_generation(uuid, uuid, uuid) to service_role;
grant execute on function public.game_store_generated(uuid, uuid, uuid, jsonb, jsonb, text, text) to service_role;
grant execute on function public.game_release_generation(uuid, uuid) to service_role;
grant execute on function public.game_start(uuid) to authenticated;
grant execute on function public.game_host_skip_turn(uuid) to authenticated;
grant execute on function public.game_host_art(uuid, text) to authenticated;
grant execute on function public.game_player_art(text, text, text) to anon, authenticated;
grant execute on function public.game_end(uuid) to authenticated;
grant execute on function public.purge_expired_games() to service_role;
