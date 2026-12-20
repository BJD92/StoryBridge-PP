-- Apply after session-lifecycle-upgrade.sql and the Game Mode upgrades.
begin;

create table if not exists public.draw_sessions (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references auth.users(id) on delete cascade,
  concept text not null check (char_length(concept) between 1 and 400),
  audience text not null check (audience in ('children','adult')),
  colour_count integer not null check (colour_count between 2 and 30),
  state jsonb not null,
  art jsonb,
  revision bigint not null default 0,
  ended boolean not null default false,
  saved_until timestamptz,
  last_activity_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '5 hours'),
  created_at timestamptz not null default clock_timestamp()
);
create unique index if not exists draw_one_active on public.draw_sessions(parent_id) where not ended and saved_until is null;
create table if not exists public.draw_players (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.draw_sessions(id) on delete cascade,
  slot integer not null check (slot between 0 and 9),
  host boolean not null default false,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  connection_hash text,
  revoked_connection_hash text,
  connection_expires_at timestamptz,
  unique(session_id,slot)
);
create table if not exists public.draw_join_codes (
  player_id uuid primary key references public.draw_players(id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  encrypted_token text not null check (encrypted_token ~ '^[a-f0-9]{160}$'),
  token_iv text not null check (token_iv ~ '^[a-f0-9]{24}$'),
  expires_at timestamptz not null
);
create table if not exists public.draw_generation_jobs (
  session_id uuid primary key references public.draw_sessions(id) on delete cascade,
  generation uuid not null,
  image_hash text,
  settings jsonb,
  policy_version integer not null default 0,
  input_screened boolean not null default false,
  output_screened boolean not null default false,
  expires_at timestamptz not null,
  colour_review_started boolean not null default false
);
alter table public.draw_generation_jobs add column if not exists colour_review_started boolean not null default false;
alter table public.draw_generation_jobs add column if not exists settings jsonb;
alter table public.draw_generation_jobs add column if not exists policy_version integer not null default 0;
alter table public.draw_generation_jobs add column if not exists input_screened boolean not null default false;
alter table public.draw_generation_jobs add column if not exists output_screened boolean not null default false;
create table if not exists public.draw_generation_limits (
  parent_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  attempts integer not null
);
alter table public.draw_sessions enable row level security;
alter table public.draw_players enable row level security;
alter table public.draw_join_codes enable row level security;
alter table public.draw_generation_jobs enable row level security;
alter table public.draw_generation_limits enable row level security;
revoke all on public.draw_sessions,public.draw_players,public.draw_join_codes,public.draw_generation_jobs,public.draw_generation_limits
  from public,anon,authenticated;
grant select on public.draw_sessions to authenticated;
grant all on public.draw_sessions,public.draw_players,public.draw_join_codes,public.draw_generation_jobs,public.draw_generation_limits to service_role;
drop policy if exists "Game Masters read their drawings" on public.draw_sessions;
create policy "Game Masters read their drawings" on public.draw_sessions for select to authenticated using (parent_id=auth.uid());

create or replace function public.draw_host_session(p_session_id uuid,p_allow_saved boolean default false)
returns public.draw_sessions language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  select * into s from public.draw_sessions where id=p_session_id and parent_id=auth.uid() for update;
  if not found or s.ended then raise exception 'Drawing not found or ended'; end if;
  if s.saved_until is not null then
    if not p_allow_saved or s.saved_until<=clock_timestamp() then raise exception 'Drawing is saved and closed or expired'; end if;
  elsif s.expires_at<=clock_timestamp() then raise exception 'Drawing has expired'; end if;
  return s;
end;
$$;

create or replace function public.draw_create(p_session_id uuid,p_concept text,p_audience text,p_colour_count integer,p_players jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_players jsonb:='[]'; entry jsonb; slot integer:=0; existing public.draw_sessions%rowtype;
begin
  if auth.uid() is null then raise exception 'Game Master authentication required'; end if;
  if public.host_is_banned(auth.uid()) then raise exception 'Game Master account is suspended'; end if;
  if p_session_id is null or p_concept is null or char_length(btrim(p_concept)) not between 1 and 400
    or p_audience is null or p_audience not in ('children','adult') or p_colour_count is null or p_colour_count not between 4 and 30
    or jsonb_typeof(p_players) is distinct from 'array' then raise exception 'Invalid drawing setup'; end if;
  if jsonb_array_length(p_players) not between 2 and 10 then raise exception 'Choose 2 to 10 players'; end if;
  for entry in select value from jsonb_array_elements(p_players) loop
    if jsonb_typeof(entry) is distinct from 'object' or jsonb_typeof(entry->'name') is distinct from 'string'
      or jsonb_typeof(entry->'token_hash') is distinct from 'string' or char_length(coalesce(btrim(entry->>'name'),'')) not between 1 and 32
      or coalesce(entry->>'token_hash','') !~ '^[a-f0-9]{64}$'
      or jsonb_typeof(entry->'host') is distinct from 'boolean' or (slot<>0 and (entry->>'host')::boolean)
      then raise exception 'Invalid drawing player'; end if;
    v_players:=v_players||jsonb_build_array(jsonb_build_object('name',btrim(entry->>'name'),'filled',0,'host',(entry->>'host')::boolean));
    slot:=slot+1;
  end loop;
  if (select count(distinct lower(value->>'name')) from jsonb_array_elements(v_players))<>slot then raise exception 'Use different player names'; end if;
  perform 1 from auth.users where id=auth.uid() for update;
  select * into existing from public.draw_sessions where id=p_session_id;
  if found then
    if existing.parent_id<>auth.uid() or existing.concept<>btrim(p_concept) or existing.audience<>p_audience
      or existing.colour_count<>p_colour_count or existing.ended or existing.saved_until is not null
      or existing.expires_at<=clock_timestamp() or jsonb_array_length(existing.state->'players')<>slot then raise exception 'Creation details do not match'; end if;
    if exists(select 1 from jsonb_array_elements(v_players) with ordinality p
      where p.value->>'name' is distinct from existing.state->'players'->(p.ordinality::integer-1)->>'name'
        or p.value->'host' is distinct from existing.state->'players'->(p.ordinality::integer-1)->'host') then
      raise exception 'Creation players do not match';
    end if;
    if exists(select 1 from public.draw_players p where p.session_id=p_session_id
      and p.token_hash is distinct from p_players->p.slot->>'token_hash') then raise exception 'Creation credentials do not match'; end if;
    return existing.id;
  end if;
  update public.draw_sessions set ended=true,revision=revision+1 where parent_id=auth.uid() and not ended and saved_until is null;
  delete from public.draw_join_codes c using public.draw_players p,public.draw_sessions s
    where c.player_id=p.id and p.session_id=s.id and s.parent_id=auth.uid() and s.ended;
  insert into public.draw_sessions(id,parent_id,concept,audience,colour_count,state)
    values(p_session_id,auth.uid(),btrim(p_concept),p_audience,p_colour_count,
      jsonb_build_object('title','Your collaborative drawing','phase','setup','players',v_players,'turn',0,'turnOrder','[]'::jsonb,
        'palette','[]'::jsonb,'regions','[]'::jsonb,'rolled',null,'lastEvent','Prepare the picture, then start drawing.'));
  slot:=0;
  for entry in select value from jsonb_array_elements(p_players) loop
    insert into public.draw_players(session_id,slot,host,token_hash)
      values(p_session_id,slot,(entry->>'host')::boolean,entry->>'token_hash');
    slot:=slot+1;
  end loop;
  return p_session_id;
end;
$$;

create or replace function public.draw_host_action(p_session_id uuid,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype; next_state jsonb; next_turn integer; order_value jsonb;
  entry public.draw_players%rowtype; raw_token text; players jsonb:='[]';
begin
  if p_action='reactivate' then perform 1 from auth.users where id=auth.uid() for update; end if;
  s:=public.draw_host_session(p_session_id,p_action in ('reactivate','end'));
  next_state:=s.state;
  if p_action='end' then
    update public.draw_sessions set ended=true,revision=revision+1 where id=s.id;
  elsif p_action='save' then
    update public.draw_sessions set saved_until=clock_timestamp()+interval '8 days',revision=revision+1 where id=s.id;
  elsif p_action='reactivate' then
    if s.saved_until is null then raise exception 'This drawing is not saved'; end if;
    update public.draw_sessions set ended=true,revision=revision+1 where parent_id=auth.uid() and id<>s.id
      and not ended and saved_until is null and expires_at<=clock_timestamp();
    if exists(select 1 from public.draw_sessions where parent_id=auth.uid() and id<>s.id and not ended and saved_until is null) then
      raise exception 'Save or end your other active drawing first';
    end if;
    for entry in select * from public.draw_players where session_id=s.id order by slot for update loop
      raw_token:=encode(extensions.gen_random_bytes(32),'hex');
      update public.draw_players set token_hash=encode(extensions.digest(raw_token,'sha256'),'hex'),
        connection_hash=null,connection_expires_at=null,revoked_connection_hash=null where id=entry.id;
      players:=players||jsonb_build_array(jsonb_build_object('slot',entry.slot,'name',s.state->'players'->entry.slot->>'name','host',entry.host,'token',raw_token));
    end loop;
    update public.draw_sessions set saved_until=null,last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours',
      revision=revision+1 where id=s.id;
  elsif p_action='start' then
    if s.state->>'phase'<>'setup' or s.art is null or jsonb_array_length(s.state->'palette')<>s.colour_count then raise exception 'Prepare the picture and palette first'; end if;
    select jsonb_agg(slot order by random()) into order_value from generate_series(0,jsonb_array_length(s.state->'players')-1) slot;
    next_state:=next_state||jsonb_build_object('phase','roll','turnOrder',order_value,'turn',(order_value->>0)::integer,
      'lastEvent','The picture is ready. Roll a colour number!');
    update public.draw_sessions set state=next_state,revision=revision+1,last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=s.id;
  elsif p_action='skip' then
    if s.state->>'phase' not in ('roll','colour') then raise exception 'There is no active turn to skip'; end if;
    select (s.state->'turnOrder'->>((ordinality::integer)%jsonb_array_length(s.state->'turnOrder')))::integer into next_turn
      from jsonb_array_elements(s.state->'turnOrder') with ordinality where value=s.state->'turn';
    next_state:=next_state||jsonb_build_object('phase','roll','turn',next_turn,'rolled',null,
      'turnReadyAt',floor(extract(epoch from clock_timestamp())*1000)+3000,'lastEvent','The Game Master skipped the turn.');
    update public.draw_sessions set state=next_state,revision=revision+1,last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=s.id;
  else raise exception 'Unknown drawing management action';
  end if;
  if p_action in ('end','save','reactivate') then
    delete from public.draw_join_codes c using public.draw_players p where c.player_id=p.id and p.session_id=s.id;
    update public.draw_players set connection_hash=null,connection_expires_at=null where session_id=s.id;
  end if;
  if p_action='reactivate' then return jsonb_build_object('session_id',s.id,'players',players); end if;
  return jsonb_build_object('session_id',s.id);
end;
$$;

create or replace function public.draw_set_palette(p_session_id uuid,p_palette jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype;
begin
  s:=public.draw_host_session(p_session_id);
  if s.state->>'phase'<>'setup' or jsonb_typeof(p_palette) is distinct from 'array' then raise exception 'Edit colours before starting'; end if;
  if jsonb_array_length(p_palette)<>s.colour_count or exists(select 1 from jsonb_array_elements_text(p_palette) c where c !~ '^#[a-fA-F0-9]{6}$')
    or (select count(distinct lower(c)) from jsonb_array_elements_text(p_palette) c)<>s.colour_count then raise exception 'Choose different six-digit colours'; end if;
  update public.draw_sessions set state=jsonb_set(state,'{palette}',p_palette),revision=revision+1,
    last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=s.id;
end;
$$;

create or replace function public.draw_create_join_code(p_session_id uuid,p_slot integer,p_token_hash text,p_code_hash text,p_encrypted_token text,p_token_iv text)
returns void language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype; player uuid;
begin
  s:=public.draw_host_session(p_session_id);
  if s.state->>'phase' not in ('roll','colour') then raise exception 'Start the drawing first'; end if;
  if coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_code_hash,'') !~ '^[a-f0-9]{64}$'
    or coalesce(p_encrypted_token,'') !~ '^[a-f0-9]{160}$' or coalesce(p_token_iv,'') !~ '^[a-f0-9]{24}$' then raise exception 'Invalid player code'; end if;
  if exists(select 1 from public.game_join_codes where code_hash=p_code_hash)
    or exists(select 1 from public.adventure_join_codes where code_hash=p_code_hash) then raise exception 'Code collision. Create another code'; end if;
  select id into player from public.draw_players where session_id=s.id and slot=p_slot and token_hash=p_token_hash for update;
  if not found then raise exception 'Player credentials not found in this browser'; end if;
  insert into public.draw_join_codes(player_id,code_hash,encrypted_token,token_iv,expires_at)
    values(player,p_code_hash,p_encrypted_token,p_token_iv,s.expires_at)
    on conflict(player_id) do update set code_hash=excluded.code_hash,encrypted_token=excluded.encrypted_token,token_iv=excluded.token_iv,expires_at=excluded.expires_at;
  update public.draw_sessions set last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=s.id;
end;
$$;

do $$ begin
  if to_regprocedure('public.redeem_storybridge_base_join_code(text)') is null then
    alter function public.redeem_storybridge_join_code(text) rename to redeem_storybridge_base_join_code;
  end if;
end $$;
create or replace function public.redeem_storybridge_join_code(p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype; code public.draw_join_codes%rowtype; session_id uuid; answer jsonb; hash text;
begin
  hash:=encode(extensions.digest(coalesce(p_code,''),'sha256'),'hex');
  select p.session_id into session_id from public.draw_join_codes c join public.draw_players p on p.id=c.player_id
    join public.draw_sessions d on d.id=p.session_id where c.code_hash=hash and c.expires_at>clock_timestamp()
      and not d.ended and d.saved_until is null and d.expires_at>clock_timestamp() and d.state->>'phase' in ('roll','colour');
  if session_id is null then return public.redeem_storybridge_base_join_code(p_code); end if;
  answer:=public.redeem_storybridge_base_join_code('');
  if answer->>'status'='busy' then return answer; end if;
  if exists(select 1 from public.game_join_codes c join public.game_players p on p.id=c.player_id join public.game_sessions d on d.id=p.session_id
      where c.code_hash=hash and c.expires_at>clock_timestamp() and not d.ended and d.saved_until is null and d.expires_at>clock_timestamp() and d.state->>'phase' not in ('setup','finished'))
    or exists(select 1 from public.adventure_join_codes c join public.adventure_participants p on p.id=c.participant_id
      join public.adventure_sessions d on d.id=p.session_id where c.code_hash=hash and c.expires_at>clock_timestamp()
        and not d.ended and not d.ended_by_parent and d.last_activity_at>clock_timestamp()-interval '2 hours') then
    return jsonb_build_object('status','ambiguous');
  end if;
  select * into s from public.draw_sessions where id=session_id for update;
  if s.ended or s.saved_until is not null or s.expires_at<=clock_timestamp() or s.state->>'phase' not in ('roll','colour') then return jsonb_build_object('status','invalid'); end if;
  delete from public.draw_join_codes where code_hash=hash and expires_at>clock_timestamp() returning * into code;
  if not found then return jsonb_build_object('status','invalid'); end if;
  update public.draw_sessions set last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=s.id;
  return jsonb_build_object('status','ok','mode','draw','encrypted_token',code.encrypted_token,'token_iv',code.token_iv);
end;
$$;

create or replace function public.draw_player_snapshot(p_token text,p_connection text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.draw_players%rowtype; s public.draw_sessions%rowtype; hash text;
begin
  if coalesce(p_token,'') !~ '^[a-fA-F0-9]{64}$' or coalesce(p_connection,'') !~ '^[a-fA-F0-9]{64}$' then raise exception 'Invalid drawing connection'; end if;
  hash:=encode(extensions.digest(p_connection,'sha256'),'hex');
  select * into p from public.draw_players where token_hash=encode(extensions.digest(p_token,'sha256'),'hex');
  if not found then raise exception 'Drawing link not found'; end if;
  select * into s from public.draw_sessions where id=p.session_id for update;
  if not found or s.ended or s.expires_at<=clock_timestamp() then raise exception 'Drawing has ended or expired'; end if;
  if s.saved_until is not null then raise exception 'Drawing is saved and closed'; end if;
  if s.state->>'phase'='setup' then raise exception 'Drawing is not ready'; end if;
  select * into p from public.draw_players where id=p.id for update;
  if not found then raise exception 'Drawing link not found'; end if;
  if p.revoked_connection_hash=hash then raise exception 'Drawing connection released'; end if;
  if p.connection_hash is distinct from hash and p.connection_expires_at>clock_timestamp() then raise exception 'Drawing link already in use'; end if;
  update public.draw_players set connection_hash=hash,connection_expires_at=clock_timestamp()+interval '2 minutes' where id=p.id;
  return jsonb_build_object('id',s.id,'revision',s.revision,'state',s.state,'slot',p.slot);
end;
$$;
create or replace function public.draw_player_art(p_token text,p_connection text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare snapshot jsonb; art jsonb;
begin
  snapshot:=public.draw_player_snapshot(p_token,p_connection);
  select d.art into art from public.draw_sessions d where d.id=(snapshot->>'id')::uuid;
  return art;
end;
$$;
create or replace function public.draw_release_connection(p_token text,p_connection text)
returns void language plpgsql security definer set search_path='' as $$
declare session uuid; phase text;
begin
  if coalesce(p_token,'') !~ '^[a-fA-F0-9]{64}$' or coalesce(p_connection,'') !~ '^[a-fA-F0-9]{64}$' then raise exception 'Invalid drawing connection'; end if;
  select session_id into session from public.draw_players
    where token_hash=encode(extensions.digest(p_token,'sha256'),'hex') and connection_hash=encode(extensions.digest(p_connection,'sha256'),'hex');
  if not found then raise exception 'Drawing connection not found'; end if;
  select state->>'phase' into phase from public.draw_sessions where id=session for update;
  if not found then raise exception 'Drawing connection not found'; end if;
  update public.draw_players set revoked_connection_hash=connection_hash,connection_hash=null,connection_expires_at=null
    where session_id=session and token_hash=encode(extensions.digest(p_token,'sha256'),'hex') and connection_hash=encode(extensions.digest(p_connection,'sha256'),'hex');
  if not found then raise exception 'Drawing connection not found'; end if;
  if phase='finished' and not exists(select 1 from public.draw_players where session_id=session
      and connection_hash is not null and connection_expires_at>clock_timestamp()) then
    update public.draw_sessions set ended=true,revision=revision+1 where id=session and not ended and saved_until is null;
  end if;
end;
$$;
create or replace function public.draw_turn_context(p_token text,p_connection text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype; p public.draw_players%rowtype;
begin
  select * into p from public.draw_players where token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
    and connection_hash=encode(extensions.digest(p_connection,'sha256'),'hex') and connection_expires_at>clock_timestamp();
  if not found then raise exception 'Drawing connection unavailable'; end if;
  select * into s from public.draw_sessions where id=p.session_id;
  if s.ended or s.saved_until is not null or s.expires_at<=clock_timestamp() or s.state->>'phase' not in ('roll','colour') then raise exception 'Drawing is unavailable'; end if;
  return jsonb_build_object('id',s.id,'revision',s.revision,'state',s.state,'slot',p.slot);
end;
$$;
create or replace function public.draw_commit_turn(p_session_id uuid,p_token text,p_connection text,p_revision bigint,p_state jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype; slot integer;
begin
  select * into s from public.draw_sessions where id=p_session_id for update;
  select p.slot into slot from public.draw_players p where p.session_id=s.id
    and p.token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
    and p.connection_hash=encode(extensions.digest(p_connection,'sha256'),'hex') and p.connection_expires_at>clock_timestamp();
  if not found or s.ended or s.saved_until is not null or s.expires_at<=clock_timestamp() or s.revision<>p_revision
    or (s.state->>'turn')::integer<>slot or s.state->>'phase' not in ('roll','colour')
    or coalesce((s.state->>'turnReadyAt')::bigint,0)>floor(extract(epoch from clock_timestamp())*1000)
    or jsonb_typeof(p_state) is distinct from 'object' then raise exception 'Drawing changed or connection expired'; end if;
  update public.draw_sessions set state=p_state,revision=revision+1,last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours'
    where id=s.id returning revision into p_revision;
  if p_state->>'phase'='finished' then delete from public.draw_join_codes c using public.draw_players p where c.player_id=p.id and p.session_id=s.id; end if;
  return p_revision;
end;
$$;

create or replace function public.draw_begin_generation(p_session_id uuid,p_parent_id uuid,p_concept text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype; quota public.draw_generation_limits%rowtype; generation uuid:=gen_random_uuid();
begin
  select * into s from public.draw_sessions where id=p_session_id and parent_id=p_parent_id for update;
  if not found or s.ended or s.saved_until is not null or s.expires_at<=clock_timestamp() or s.state->>'phase'<>'setup'
    or public.host_is_banned(p_parent_id) then raise exception 'Drawing cannot be prepared'; end if;
  if p_concept is not null and char_length(btrim(p_concept)) not between 1 and 400 then raise exception 'Invalid drawing idea'; end if;
  if exists(select 1 from public.draw_generation_jobs where session_id=s.id and expires_at>clock_timestamp()) then raise exception 'Drawing preparation is already running'; end if;
  insert into public.draw_generation_limits values(p_parent_id,clock_timestamp(),0) on conflict(parent_id) do nothing;
  select * into quota from public.draw_generation_limits where parent_id=p_parent_id for update;
  if quota.window_started_at<=clock_timestamp()-interval '1 hour' then
    update public.draw_generation_limits set window_started_at=clock_timestamp(),attempts=1 where parent_id=p_parent_id;
  elsif quota.attempts>=6 then raise exception 'Wait before preparing another drawing';
  else update public.draw_generation_limits set attempts=attempts+1 where parent_id=p_parent_id; end if;
  insert into public.draw_generation_jobs(session_id,generation,image_hash,expires_at,policy_version)
    values(s.id,generation,null,clock_timestamp()+interval '10 minutes',1)
    on conflict(session_id) do update set generation=excluded.generation,image_hash=null,settings=null,policy_version=1,input_screened=false,output_screened=false,
      expires_at=excluded.expires_at,colour_review_started=false;
  if p_concept is not null then update public.draw_sessions set concept=btrim(p_concept) where id=s.id; end if;
  return jsonb_build_object('generation',generation,'colour_count',s.colour_count,'audience',s.audience);
end;
$$;
create or replace function public.draw_generation_context(p_session_id uuid,p_parent_id uuid,p_generation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare context record;
begin
  select case when j.settings->>'paletteId' in ('nature','ocean','pastels','bright','earth','custom')
      then jsonb_array_length(j.settings->'colours') else s.colour_count end as colour_count,
    s.concept,s.audience,j.image_hash,j.settings,j.policy_version,j.input_screened,j.output_screened
    into context from public.draw_sessions s join public.draw_generation_jobs j on j.session_id=s.id
    where s.id=p_session_id and s.parent_id=p_parent_id and j.generation=p_generation and j.expires_at>clock_timestamp()
      and not s.ended and s.saved_until is null and s.expires_at>clock_timestamp() and s.state->>'phase'='setup'
      and not public.host_is_banned(p_parent_id);
  if not found then raise exception 'Drawing preparation expired or was closed'; end if;
  return jsonb_build_object('colour_count',context.colour_count,'concept',context.concept,'audience',context.audience,
    'image_hash',context.image_hash,'settings',context.settings,'policy_version',context.policy_version,
    'input_screened',context.input_screened,'output_screened',context.output_screened);
end;
$$;
create or replace function public.draw_configure_generation(p_session_id uuid,p_parent_id uuid,p_generation uuid,p_settings jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.draw_sessions where id=p_session_id and parent_id=p_parent_id for update;
  perform public.draw_generation_context(p_session_id,p_parent_id,p_generation);
  if jsonb_typeof(p_settings) is distinct from 'object'
    or p_settings-array['themeId','complexity','subject','setting','mood','paletteId','colours']<>'{}'::jsonb
    or coalesce(p_settings->>'themeId','') not in ('custom','garden','woodland','underwater','dinosaurs','space','castles')
    or coalesce(p_settings->>'complexity','') not in ('simple','standard','detailed')
    or jsonb_typeof(p_settings->'subject') is distinct from 'string' or char_length(p_settings->>'subject')>50
    or jsonb_typeof(p_settings->'setting') is distinct from 'string' or char_length(p_settings->>'setting')>60
    or coalesce(p_settings->>'mood','invalid') not in ('','calm','playful','adventurous')
    then raise exception 'Invalid drawing settings'; end if;
  if coalesce(p_settings->>'paletteId','ai') not in ('ai','nature','ocean','pastels','bright','earth','custom') then
    raise exception 'Invalid drawing palette';
  end if;
  if coalesce(p_settings->>'paletteId','ai')='ai' then
    if p_settings ? 'colours' and p_settings->'colours'<>'[]'::jsonb then raise exception 'AI chooses requires no fixed palette'; end if;
  else
    if jsonb_typeof(p_settings->'colours') is distinct from 'array' then raise exception 'Invalid drawing palette colours'; end if;
    if jsonb_array_length(p_settings->'colours') not between 4 and 30
      or exists(select 1 from jsonb_array_elements_text(p_settings->'colours') c where c !~ '^#[a-f0-9]{6}$')
      or (select count(distinct c) from jsonb_array_elements_text(p_settings->'colours') c)<>jsonb_array_length(p_settings->'colours')
      then raise exception 'Choose 4 to 30 different palette colours'; end if;
  end if;
  update public.draw_generation_jobs set settings=p_settings,input_screened=true
    where session_id=p_session_id and generation=p_generation and image_hash is null and not input_screened;
  if not found then raise exception 'Drawing preparation is already configured'; end if;
end;
$$;
create or replace function public.draw_begin_colour_review(p_session_id uuid,p_parent_id uuid,p_generation uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare context jsonb; claimed uuid;
begin
  perform 1 from public.draw_sessions where id=p_session_id and parent_id=p_parent_id for update;
  context:=public.draw_generation_context(p_session_id,p_parent_id,p_generation);
  if context->>'image_hash' is null then raise exception 'The prepared image is not ready for colour review'; end if;
  update public.draw_generation_jobs set colour_review_started=true
    where session_id=p_session_id and generation=p_generation and not colour_review_started returning generation into claimed;
  if claimed is null then raise exception 'The colour review is already running or finished'; end if;
  return context;
end;
$$;
create or replace function public.draw_generation_image(p_session_id uuid,p_parent_id uuid,p_generation uuid,p_image text)
returns void language plpgsql security definer set search_path='' as $$
declare context jsonb;
begin
  context:=public.draw_generation_context(p_session_id,p_parent_id,p_generation);
  if (context->>'policy_version')::integer=1 and not (context->>'input_screened')::boolean then
    raise exception 'The drawing idea has not passed screening';
  end if;
  update public.draw_generation_jobs set image_hash=encode(extensions.digest(p_image,'sha256'),'hex')
    where session_id=p_session_id and generation=p_generation and image_hash is null
      and not colour_review_started and not output_screened;
  if not found then raise exception 'The prepared image has already been recorded'; end if;
end;
$$;
create or replace function public.draw_approve_art(p_session_id uuid,p_parent_id uuid,p_generation uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.draw_sessions where id=p_session_id and parent_id=p_parent_id for update;
  perform public.draw_generation_context(p_session_id,p_parent_id,p_generation);
  update public.draw_generation_jobs set output_screened=true where session_id=p_session_id and generation=p_generation
    and policy_version=1 and input_screened and image_hash is not null and colour_review_started and not output_screened;
  if not found then raise exception 'The drawing cannot be approved or is already approved'; end if;
end;
$$;
create or replace function public.draw_store_art(p_session_id uuid,p_parent_id uuid,p_generation uuid,p_title text,p_palette jsonb,p_art jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare regions jsonb; context jsonb;
begin
  perform 1 from public.draw_sessions where id=p_session_id for update;
  context:=public.draw_generation_context(p_session_id,p_parent_id,p_generation);
  if not exists(select 1 from public.draw_generation_jobs where session_id=p_session_id and generation=p_generation
    and image_hash=encode(extensions.digest(p_art->>'image','sha256'),'hex')) then raise exception 'The prepared image does not match'; end if;
  if context->'settings'->>'paletteId' in ('nature','ocean','pastels','bright','earth','custom')
    and p_palette is distinct from context->'settings'->'colours' then raise exception 'The prepared palette does not match selected colours'; end if;
  if (context->>'policy_version')::integer=1 and
    (not (context->>'input_screened')::boolean or not (context->>'output_screened')::boolean) then
    raise exception 'The drawing has not passed required screening';
  end if;
  select jsonb_agg(jsonb_build_object('id',r->'id','colour',r->'colour','filledBy',null) order by (r->>'id')::integer)
    into regions from jsonb_array_elements(p_art->'regions') r;
  update public.draw_sessions set colour_count=(context->>'colour_count')::integer,art=p_art,state=state||
    case when context->'settings' is not null and context->'settings'<>'null'::jsonb then jsonb_build_object('drawSettings',context->'settings') else '{}'::jsonb end||
    jsonb_build_object('title',p_title,'palette',p_palette,'regions',regions,
    'artVersion',p_generation,'lastEvent','Picture prepared. Review the colours and start when ready.'),
    revision=revision+1,last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=p_session_id;
  delete from public.draw_generation_jobs where session_id=p_session_id;
end;
$$;
create or replace function public.draw_cancel_generation(p_session_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype;
begin
  s:=public.draw_host_session(p_session_id);
  if s.state->>'phase'<>'setup' then raise exception 'The drawing has started'; end if;
  delete from public.draw_generation_jobs where session_id=s.id;
end;
$$;
create or replace function public.draw_fail_generation(p_session_id uuid,p_parent_id uuid,p_generation uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.draw_sessions where id=p_session_id and parent_id=p_parent_id for update;
  if not found then raise exception 'Drawing not found'; end if;
  delete from public.draw_generation_jobs where session_id=p_session_id and generation=p_generation;
end;
$$;
create or replace function public.draw_host_activity(p_session_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare s public.draw_sessions%rowtype;
begin
  s:=public.draw_host_session(p_session_id);
  update public.draw_sessions set last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours' where id=s.id;
end;
$$;
create or replace function public.draw_player_activity(p_token text,p_connection text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(p_token,'') !~ '^[a-fA-F0-9]{64}$' or coalesce(p_connection,'') !~ '^[a-fA-F0-9]{64}$' then raise exception 'Invalid drawing connection'; end if;
  update public.draw_sessions s set last_activity_at=clock_timestamp(),expires_at=clock_timestamp()+interval '5 hours'
    from public.draw_players p where s.id=p.session_id and not s.ended and s.saved_until is null and s.expires_at>clock_timestamp()
      and p.token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
      and p.connection_hash=encode(extensions.digest(p_connection,'sha256'),'hex') and p.connection_expires_at>clock_timestamp();
  if not found then raise exception 'Drawing has ended or expired'; end if;
end;
$$;
create or replace function public.draw_checkin(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.draw_host_session(p_session_id);
  return (select jsonb_agg(jsonb_build_object('slot',slot,'connected',coalesce(connection_expires_at>clock_timestamp(),false)) order by slot)
    from public.draw_players where session_id=p_session_id);
end;
$$;
create or replace function public.draw_cleanup()
returns void language plpgsql security definer set search_path='' as $$
declare session uuid;
begin
  for session in select id from public.draw_sessions where ended or saved_until<=clock_timestamp()
      or (saved_until is null and (expires_at<=clock_timestamp() or state->>'phase'='finished')) for update skip locked loop
    delete from public.draw_sessions d where d.id=session and (d.ended or d.saved_until<=clock_timestamp()
      or (d.saved_until is null and (d.expires_at<=clock_timestamp() or (d.state->>'phase'='finished'
        and not exists(select 1 from public.draw_players p where p.session_id=d.id
          and p.connection_hash is not null and p.connection_expires_at>clock_timestamp())))));
  end loop;
end;
$$;

revoke all on function public.draw_host_session(uuid,boolean),public.redeem_storybridge_base_join_code(text) from public,anon,authenticated;
revoke all on function public.draw_turn_context(text,text),public.draw_commit_turn(uuid,text,text,bigint,jsonb),
  public.draw_begin_generation(uuid,uuid,text),public.draw_generation_context(uuid,uuid,uuid),
  public.draw_generation_image(uuid,uuid,uuid,text),public.draw_store_art(uuid,uuid,uuid,text,jsonb,jsonb),
  public.draw_configure_generation(uuid,uuid,uuid,jsonb),
  public.draw_approve_art(uuid,uuid,uuid),
  public.draw_fail_generation(uuid,uuid,uuid),public.draw_begin_colour_review(uuid,uuid,uuid),public.draw_cleanup() from public,anon,authenticated;
grant execute on function public.draw_turn_context(text,text),public.draw_commit_turn(uuid,text,text,bigint,jsonb),
  public.draw_begin_generation(uuid,uuid,text),public.draw_generation_context(uuid,uuid,uuid),
  public.draw_generation_image(uuid,uuid,uuid,text),public.draw_store_art(uuid,uuid,uuid,text,jsonb,jsonb),
  public.draw_configure_generation(uuid,uuid,uuid,jsonb),
  public.draw_approve_art(uuid,uuid,uuid),
  public.draw_fail_generation(uuid,uuid,uuid),public.draw_begin_colour_review(uuid,uuid,uuid) to service_role;
revoke all on function public.draw_create(uuid,text,text,integer,jsonb),public.draw_host_action(uuid,text),
  public.draw_set_palette(uuid,jsonb),public.draw_create_join_code(uuid,integer,text,text,text,text),public.draw_cancel_generation(uuid),
  public.draw_host_activity(uuid),public.draw_checkin(uuid) from public,anon;
grant execute on function public.draw_create(uuid,text,text,integer,jsonb),public.draw_host_action(uuid,text),
  public.draw_set_palette(uuid,jsonb),public.draw_create_join_code(uuid,integer,text,text,text,text),public.draw_cancel_generation(uuid),
  public.draw_host_activity(uuid),public.draw_checkin(uuid) to authenticated;
revoke all on function public.draw_player_snapshot(text,text),public.draw_player_art(text,text),public.draw_release_connection(text,text),
  public.draw_player_activity(text,text),public.redeem_storybridge_join_code(text) from public;
grant execute on function public.draw_player_snapshot(text,text),public.draw_player_art(text,text),public.draw_release_connection(text,text),
  public.draw_player_activity(text,text),public.redeem_storybridge_join_code(text) to anon,authenticated;
do $$ begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('draw-mode-cleanup','* * * * *','select public.draw_cleanup()');
  end if;
end $$;
commit;
