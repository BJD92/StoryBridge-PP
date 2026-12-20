create extension if not exists pgcrypto with schema extensions;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('story-art', 'story-art', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.adventure_sessions (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references auth.users (id) on delete cascade,
  child_token_hash text not null unique,
  hero text not null check (char_length(hero) between 1 and 24),
  hero_gender text not null default 'girl' check (hero_gender in ('girl', 'boy')),
  choice_override boolean not null default false,
  concept text not null check (char_length(concept) between 1 and 400),
  audience text not null default 'children' check (audience in ('children', 'adult')),
  tone text not null check (tone in ('wonder', 'mystery', 'funny', 'brave')),
  generated_story jsonb,
  personalized_ending boolean not null default false,
  teamwork_challenges boolean not null default false,
  character_setup boolean not null default false,
  characters_locked boolean not null default false,
  characters_revision uuid,
  discussion_notes jsonb not null default '{}'::jsonb check (jsonb_typeof(discussion_notes) = 'object'),
  discussion_complete boolean not null default false,
  timer_updated_at timestamptz,
  chapter_count bigint not null default 6 check (chapter_count between 1 and 50039995859672),
  challenge_count bigint not null default 0 check (challenge_count >= 0 and challenge_count < chapter_count),
  challenge_source text not null default 'builtin' check (challenge_source in ('builtin', 'ai', 'mixed')),
  challenges_created bigint not null default 0 check (challenges_created >= 0),
  challenge jsonb,
  challenge_solved boolean not null default false,
  chapter bigint not null default 0 check (chapter between 0 and chapter_count - 1),
  participant_count integer not null default 1 check (participant_count between 1 and 10),
  turn_order integer[] not null default array[0]::integer[],
  turn_position integer not null default 0 check (turn_position >= 0 and turn_position < participant_count),
  last_choice_index integer check (last_choice_index between 0 and 1),
  started boolean not null default false,
  paused boolean not null default true,
  image_safety_paused boolean not null default false,
  remaining_seconds bigint not null default 1080 check (remaining_seconds between 0 and chapter_count * 180),
  ended boolean not null default false,
  ended_by_parent boolean not null default false,
  completed_by_players boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.adventure_participants (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.adventure_sessions (id) on delete cascade,
  slot integer not null check (slot between 0 and 19),
  label text not null check (char_length(label) between 1 and 32),
  gender text not null default 'girl' check (gender in ('girl', 'boy')),
  child_token_hash text not null unique check (child_token_hash ~ '^[a-f0-9]{64}$'),
  last_seen_at timestamptz,
  ready_at timestamptz,
  connection_hash text,
  connection_expires_at timestamptz,
  revoked_connection_hash text,
  created_at timestamptz not null default now(),
  unique (session_id, slot)
);

alter table public.adventure_sessions
  add column if not exists image_safety_paused boolean not null default false,
  add column if not exists discussion_complete boolean not null default false;

alter table public.adventure_participants
  add column if not exists connection_hash text,
  add column if not exists connection_expires_at timestamptz,
  add column if not exists revoked_connection_hash text;

alter table public.adventure_sessions enable row level security;
revoke all on public.adventure_sessions from public, anon, authenticated;
grant select, insert, update on public.adventure_sessions to authenticated;
grant select on public.adventure_sessions to service_role;
alter table public.adventure_participants enable row level security;
revoke all on public.adventure_participants from public, anon, authenticated;
grant select on public.adventure_participants to authenticated;
grant select on public.adventure_participants to service_role;

drop policy if exists "Parents read their own adventures" on public.adventure_sessions;
create policy "Parents read their own adventures"
  on public.adventure_sessions for select to authenticated
  using (auth.uid() = parent_id);

drop policy if exists "Parents create their own adventures" on public.adventure_sessions;
create policy "Parents create their own adventures"
  on public.adventure_sessions for insert to authenticated
  with check (auth.uid() = parent_id);

drop policy if exists "Parents update their own adventures" on public.adventure_sessions;
create policy "Parents update their own adventures"
  on public.adventure_sessions for update to authenticated
  using (auth.uid() = parent_id)
  with check (auth.uid() = parent_id);

drop policy if exists "Parents read their adventure participants" on public.adventure_participants;
create policy "Parents read their adventure participants"
  on public.adventure_participants for select to authenticated
  using (exists (
    select 1 from public.adventure_sessions as s
    where s.id = adventure_participants.session_id
      and s.parent_id = auth.uid()
  ));

drop function if exists public.get_child_adventure(text);
drop function if exists public.child_mark_ready(text);
drop function if exists public.set_child_timer(text, bigint, boolean);
drop function if exists public.advance_ai_child_option(text, bigint, integer, jsonb);
drop function if exists public.advance_ai_child_option(text, bigint, integer, jsonb, text, uuid);
drop function if exists public.child_answer_challenge(text, text, bigint, integer);

create or replace function public.lock_player_connection(p_token text, p_connection text, p_claim boolean)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  player public.adventure_participants%rowtype;
  v_connection_hash text;
  v_now timestamptz := clock_timestamp();
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$'
     or p_connection is null or p_connection !~ '^[a-fA-F0-9]{64}$'
     or p_claim is null then
    raise exception 'Invalid player connection';
  end if;
  v_connection_hash := encode(extensions.digest(p_connection, 'sha256'), 'hex');
  select * into player from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    for update;
  if not found then
    raise exception 'Story link not found';
  end if;
  if exists (select 1 from public.adventure_sessions as s
             where s.id = player.session_id and (s.ended_by_parent or s.completed_by_players)) then
    raise exception 'Adventure has ended';
  end if;
  v_now := clock_timestamp();
  if player.revoked_connection_hash = v_connection_hash then
    raise exception 'Player connection released';
  end if;
  if player.connection_hash is distinct from v_connection_hash
     and (not p_claim or player.connection_expires_at > v_now) then
    raise exception 'Player link already in use';
  end if;
  if not p_claim and (player.connection_expires_at is null or player.connection_expires_at <= v_now) then
    raise exception 'Player connection expired';
  end if;
  update public.adventure_participants as p
    set connection_hash = v_connection_hash,
        connection_expires_at = v_now + interval '2 minutes',
        last_seen_at = v_now
    where p.id = player.id;
  return player.id;
end;
$$;

create or replace function public.parent_release_player_connection(p_session_id uuid, p_slot integer)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null then
    raise exception 'Game Master authentication required';
  end if;
  update public.adventure_participants as p
    set revoked_connection_hash = coalesce(p.connection_hash, p.revoked_connection_hash),
        connection_hash = null,
        connection_expires_at = null,
        last_seen_at = null
    where p.session_id = p_session_id and p.slot = p_slot
      and exists (select 1 from public.adventure_sessions as s
                  where s.id = p.session_id and s.parent_id = auth.uid());
  if not found then
    raise exception 'Player not found';
  end if;
end;
$$;

revoke all on function public.lock_player_connection(text, text, boolean) from public, anon, authenticated;
revoke all on function public.parent_release_player_connection(uuid, integer) from public, anon, authenticated;
grant execute on function public.lock_player_connection(text, text, boolean) to service_role;
grant execute on function public.parent_release_player_connection(uuid, integer) to authenticated;

create table if not exists public.adventure_challenge_answers (
  session_id uuid primary key references public.adventure_sessions (id) on delete cascade,
  chapter bigint not null,
  correct_index integer not null check (correct_index between 0 and 2)
);

alter table public.adventure_challenge_answers enable row level security;
revoke all on public.adventure_challenge_answers from public, anon, authenticated;

create table if not exists public.adventure_challenge_jobs (
  session_id uuid primary key references public.adventure_sessions (id) on delete cascade,
  challenge_id uuid not null,
  generation_id uuid not null,
  expires_at timestamptz not null
);
alter table public.adventure_challenge_jobs enable row level security;
revoke all on public.adventure_challenge_jobs from public, anon, authenticated;

create or replace function public.parent_manage_challenge(
  p_session_id uuid, p_challenge_id uuid, p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_remaining bigint;
begin
  if auth.uid() is null or p_session_id is null or p_challenge_id is null or
      p_action is null or p_action not in ('skip', 'replace') then
    raise exception 'Invalid challenge action';
  end if;
  select * into session_row from public.adventure_sessions as s
    where s.id = p_session_id and s.parent_id = auth.uid() for update;
  if not found then raise exception 'Adventure not found'; end if;
  if session_row.ended or not session_row.discussion_complete or session_row.challenge_solved or session_row.challenge is null or
      session_row.challenge->>'id' is distinct from p_challenge_id::text then
    raise exception 'This challenge is no longer active';
  end if;
  v_now := clock_timestamp();
  v_remaining := session_row.remaining_seconds;
  if session_row.started and not session_row.paused and session_row.timer_updated_at is not null then
    v_remaining := greatest(0, v_remaining -
      greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::bigint));
  end if;
  if v_remaining = 0 then raise exception 'The adventure timer has ended'; end if;
  delete from public.adventure_challenge_jobs where session_id = p_session_id;
  delete from public.adventure_challenge_answers where session_id = p_session_id;
  if p_action = 'replace' then
    update public.adventure_sessions
      set remaining_seconds = v_remaining,
          timer_updated_at = null,
          challenge = jsonb_build_object('id', gen_random_uuid(), 'source', 'ai', 'status', 'pending'),
          challenge_solved = false
      where id = p_session_id returning * into session_row;
  else
    update public.adventure_sessions
      set remaining_seconds = v_remaining,
          timer_updated_at = case when started and not paused then v_now else null end,
          challenge = jsonb_set(challenge, '{status}', '"skipped"'::jsonb) - 'generation_started_at',
          challenge_solved = true
      where id = p_session_id returning * into session_row;
  end if;
  return to_jsonb(session_row);
end;
$$;

create or replace function public.claim_ai_challenge(
  p_session_id uuid, p_challenge_id uuid, p_parent_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  job public.adventure_challenge_jobs%rowtype;
  v_now timestamptz := clock_timestamp();
  v_generation_id uuid := gen_random_uuid();
begin
  if p_session_id is null or p_challenge_id is null or p_parent_id is null then
    raise exception 'Invalid challenge request';
  end if;
  select * into session_row from public.adventure_sessions as s
    where s.id = p_session_id and s.parent_id = p_parent_id for update;
  if not found then raise exception 'Adventure not found'; end if;
  if session_row.ended or session_row.challenge_solved or
      session_row.challenge->>'id' is distinct from p_challenge_id::text or
      session_row.challenge->>'source' is distinct from 'ai' or
      coalesce(session_row.challenge->>'status', '') not in ('pending', 'generating') then
    raise exception 'This challenge cannot be generated';
  end if;
  v_now := clock_timestamp();
  select * into job from public.adventure_challenge_jobs where session_id = p_session_id;
  if found and job.challenge_id = p_challenge_id and job.expires_at > v_now then
    return jsonb_build_object('claimed', false);
  end if;
  insert into public.adventure_challenge_jobs (session_id, challenge_id, generation_id, expires_at)
    values (p_session_id, p_challenge_id, v_generation_id, v_now + interval '3 minutes')
    on conflict (session_id) do update
      set challenge_id = excluded.challenge_id, generation_id = excluded.generation_id,
          expires_at = excluded.expires_at;
  update public.adventure_sessions
    set challenge = challenge || jsonb_build_object('status', 'generating', 'generation_started_at', v_now)
    where id = p_session_id;
  return jsonb_build_object('claimed', true, 'generation_id', v_generation_id);
end;
$$;

create or replace function public.finish_ai_challenge(
  p_session_id uuid, p_challenge_id uuid, p_parent_id uuid, p_generation_id uuid,
  p_failed boolean, p_puzzle jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  job public.adventure_challenge_jobs%rowtype;
  option_count integer;
begin
  if p_session_id is null or p_challenge_id is null or p_parent_id is null or
      p_generation_id is null or p_failed is null then
    raise exception 'Invalid challenge result';
  end if;
  select * into session_row from public.adventure_sessions as s
    where s.id = p_session_id and s.parent_id = p_parent_id for update;
  if not found then raise exception 'Adventure not found'; end if;
  select * into job from public.adventure_challenge_jobs where session_id = p_session_id;
  if not found or job.challenge_id <> p_challenge_id or job.generation_id <> p_generation_id or
      session_row.ended or session_row.challenge_solved or
      session_row.challenge->>'id' is distinct from p_challenge_id::text then
    return jsonb_build_object('applied', false);
  end if;
  if p_failed then
    update public.adventure_sessions
      set challenge = jsonb_set(challenge, '{status}', '"failed"'::jsonb) - 'generation_started_at'
      where id = p_session_id;
  else
    if jsonb_typeof(p_puzzle) is distinct from 'object' or
        jsonb_typeof(p_puzzle->'question') is distinct from 'string' or
        length(btrim(p_puzzle->>'question')) not between 1 and 500 or
        jsonb_typeof(p_puzzle->'options') is distinct from 'array' or
        jsonb_array_length(p_puzzle->'options') <> 3 or
        coalesce(p_puzzle->>'correct_index', '') !~ '^[0-2]$' then
      raise exception 'Invalid AI challenge';
    end if;
    select count(distinct lower(btrim(value #>> '{}'))) into option_count
      from jsonb_array_elements(p_puzzle->'options') as item(value)
      where jsonb_typeof(value) = 'string' and length(btrim(value #>> '{}')) between 1 and 160;
    if option_count <> 3 then raise exception 'Invalid AI challenge options'; end if;
    insert into public.adventure_challenge_answers (session_id, chapter, correct_index)
      values (p_session_id, session_row.chapter, (p_puzzle->>'correct_index')::integer)
      on conflict (session_id) do update
        set chapter = excluded.chapter, correct_index = excluded.correct_index;
    update public.adventure_sessions
      set challenge = jsonb_build_object('id', p_challenge_id, 'source', 'ai', 'status', 'ready',
        'question', btrim(p_puzzle->>'question'), 'options', p_puzzle->'options')
      where id = p_session_id;
  end if;
  delete from public.adventure_challenge_jobs where session_id = p_session_id;
  return jsonb_build_object('applied', true);
end;
$$;

revoke all on function public.parent_manage_challenge(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.claim_ai_challenge(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.finish_ai_challenge(uuid, uuid, uuid, uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.parent_manage_challenge(uuid, uuid, text) to authenticated;
grant execute on function public.claim_ai_challenge(uuid, uuid, uuid) to service_role;
grant execute on function public.finish_ai_challenge(uuid, uuid, uuid, uuid, boolean, jsonb) to service_role;

create or replace function public.prepare_adventure_challenge()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  starting boolean;
  made bigint;
  remaining_challenges bigint;
  remaining_chapters bigint;
  question text;
  answer text;
  wrong_one text;
  wrong_two text;
  options text[];
  first_number integer;
  second_number integer;
  result_number integer;
  kind integer;
begin
  if new.generated_story is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    starting := true;
  elsif new.chapter = 0 and not new.started and
      (new.generated_story is distinct from old.generated_story or
       new.challenge_count is distinct from old.challenge_count or
       new.challenge_source is distinct from old.challenge_source) then
    starting := true;
  elsif new.chapter = old.chapter + 1 and
      new.generated_story is distinct from old.generated_story then
    starting := false;
  else
    return new;
  end if;

  made := case when starting then 0 else new.challenges_created end;
  remaining_challenges := new.challenge_count - made;
  remaining_chapters := new.chapter_count - 1 - new.chapter;
  delete from public.adventure_challenge_answers where session_id = new.id;
  delete from public.adventure_challenge_jobs where session_id = new.id;

  if remaining_chapters > 0 and remaining_challenges > 0 and
      random() < remaining_challenges::double precision / remaining_chapters::double precision then
    if new.challenge_source = 'ai' or (new.challenge_source = 'mixed' and random() < 0.5) then
      update public.adventure_sessions
        set challenges_created = made + 1,
            challenge = jsonb_build_object('id', gen_random_uuid(), 'source', 'ai', 'status', 'pending'),
            challenge_solved = false
        where id = new.id;
      return new;
    end if;
    kind := floor(random() * 3)::integer;
    if kind = 0 then
      first_number := case when new.audience = 'adult' then 6 else 2 end + floor(random() * 10)::integer;
      second_number := case when new.audience = 'adult' then 4 else 1 end + floor(random() * 9)::integer;
      if new.audience = 'adult' then
        result_number := first_number * second_number;
        question := 'Solve the equation: ' || first_number || ' x ' || second_number || ' = ?';
      else
        result_number := first_number + second_number;
        question := 'Solve the equation: ' || first_number || ' + ' || second_number || ' = ?';
      end if;
      answer := result_number::text;
      wrong_one := (result_number - 1)::text;
      wrong_two := (result_number + 1)::text;
    elsif kind = 1 then
      first_number := 2 + floor(random() * 10)::integer;
      second_number := case when new.audience = 'adult' then 5 else 2 end + floor(random() * 4)::integer;
      result_number := first_number + 3 * second_number;
      question := 'What number comes next: ' || first_number || ', ' ||
        (first_number + second_number) || ', ' || (first_number + 2 * second_number) || ', ?';
      answer := result_number::text;
      wrong_one := (result_number - 1)::text;
      wrong_two := (result_number + 1)::text;
    else
      if new.audience = 'adult' then
        select r.question, r.answer, r.wrong_one, r.wrong_two
          into question, answer, wrong_one, wrong_two
          from (values
            ('A key is in one of three boxes: red, blue, or green. Red is empty and it is not in blue. Which box holds it?', 'Green', 'Red', 'Blue'),
            ('Silver is before gold, and copper is after gold. Which comes last?', 'Copper', 'Silver', 'Gold'),
            ('A kilogram of feathers and a kilogram of stones are weighed. Which is heavier?', 'They weigh the same', 'Feathers', 'Stones'),
            ('All silver keys open the cabinet. This key is silver. What follows?', 'It opens the cabinet', 'It opens nothing', 'It must be gold'),
            ('Four people each shake hands once with every other person. How many handshakes happen?', '6', '4', '8')
          ) as r(question, answer, wrong_one, wrong_two)
          order by random() limit 1;
      else
        select r.question, r.answer, r.wrong_one, r.wrong_two
          into question, answer, wrong_one, wrong_two
          from (values
            ('What has hands but cannot clap?', 'A clock', 'A tree', 'A river'),
            ('What has keys but cannot open locks?', 'A piano', 'A candle', 'A compass'),
            ('What gets wetter while drying?', 'A towel', 'A stone', 'A lantern'),
            ('What has many teeth but cannot bite?', 'A comb', 'A pillow', 'A balloon'),
            ('What has one eye but cannot see?', 'A needle', 'A book', 'A cloud')
          ) as r(question, answer, wrong_one, wrong_two)
          order by random() limit 1;
      end if;
    end if;
    select array_agg(item order by random()) into options
      from unnest(array[answer, wrong_one, wrong_two]) as item;
    insert into public.adventure_challenge_answers (session_id, chapter, correct_index)
      values (new.id, new.chapter, array_position(options, answer) - 1);
    update public.adventure_sessions
      set challenges_created = made + 1,
          challenge = jsonb_build_object('id', gen_random_uuid(), 'source', 'builtin', 'status', 'ready', 'question', question, 'options', to_jsonb(options)),
          challenge_solved = false
      where id = new.id;
  else
    update public.adventure_sessions
      set challenges_created = made, challenge = null, challenge_solved = false
      where id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function public.prepare_adventure_challenge() from public, anon, authenticated;
drop trigger if exists adventure_prepare_challenge on public.adventure_sessions;
create trigger adventure_prepare_challenge
  after insert or update of generated_story, challenge_count, challenge_source on public.adventure_sessions
  for each row execute function public.prepare_adventure_challenge();

create or replace function public.child_answer_challenge(
  p_token text, p_connection text, p_chapter bigint, p_challenge_id uuid, p_answer_index integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  player_slot integer;
  player_session uuid;
  correct_index integer;
  correct boolean;
begin
  perform public.lock_player_connection(p_token, p_connection, false);
  if p_chapter is null or p_chapter < 0 or p_challenge_id is null or
      p_answer_index is null or p_answer_index not between 0 and 2 then
    raise exception 'Invalid challenge answer';
  end if;
  select p.session_id, p.slot into player_session, player_slot
    from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  select * into session_row from public.adventure_sessions as s
    where s.id = player_session for update;
  if not found or session_row.ended or not session_row.started or session_row.chapter <> p_chapter then
    raise exception 'This challenge is no longer active';
  end if;
  if not session_row.discussion_complete then
    raise exception 'Wait for the Game Master to finish the discussion';
  end if;
  if not session_row.paused and session_row.timer_updated_at is not null and
      session_row.remaining_seconds <= extract(epoch from (clock_timestamp() - session_row.timer_updated_at)) then
    raise exception 'The adventure timer has ended';
  end if;
  if session_row.turn_order[session_row.turn_position + 1] <> player_slot then
    raise exception 'It is another player''s turn to answer';
  end if;
  if session_row.challenge is null then
    raise exception 'There is no challenge in this chapter';
  end if;
  if session_row.challenge->>'id' is distinct from p_challenge_id::text then
    raise exception 'This challenge has changed';
  end if;
  if session_row.challenge->>'status' = 'skipped' then
    raise exception 'This challenge was skipped';
  end if;
  if session_row.challenge_solved then
    return jsonb_build_object('correct', true, 'chapter', session_row.chapter, 'challenge_id', p_challenge_id);
  end if;
  select a.correct_index into correct_index
    from public.adventure_challenge_answers as a
    where a.session_id = session_row.id and a.chapter = session_row.chapter;
  if not found then
    raise exception 'The challenge answer is unavailable';
  end if;
  correct := p_answer_index = correct_index;
  if correct then
    update public.adventure_sessions
      set challenge_solved = true,
          timer_updated_at = case when started and not paused then clock_timestamp() else null end
      where id = session_row.id;
  end if;
  return jsonb_build_object('correct', correct, 'chapter', session_row.chapter, 'challenge_id', p_challenge_id);
end;
$$;

revoke all on function public.child_answer_challenge(text, text, bigint, uuid, integer) from public, anon, authenticated;
grant execute on function public.child_answer_challenge(text, text, bigint, uuid, integer) to anon, authenticated;

create or replace function public.parent_create_adventure_participants(
  p_session_id uuid,
  p_participants jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  participant jsonb;
  participant_label text;
  participant_gender text;
  token_hash text;
  slot_index integer := 0;
  shuffled_order integer[];
begin
  if auth.uid() is null or p_session_id is null then
    raise exception 'Game Master authentication required';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = p_session_id
      and s.parent_id = auth.uid()
    for update;

  if not found then
    raise exception 'Adventure not found';
  end if;
  if p_participants is null or jsonb_typeof(p_participants) <> 'array' then
    raise exception 'Invalid player list';
  end if;
  if jsonb_array_length(p_participants) <> session_row.participant_count then
    raise exception 'The number of player links does not match the adventure';
  end if;
  if exists (select 1 from public.adventure_participants where session_id = p_session_id) then
    raise exception 'Player links have already been created for this adventure';
  end if;

  for participant in select value from jsonb_array_elements(p_participants)
  loop
    participant_label := participant->>'label';
    participant_gender := participant->>'gender';
    token_hash := participant->>'child_token_hash';
    if jsonb_typeof(participant) <> 'object'
       or participant_label is null
       or char_length(participant_label) not between 1 and 24
       or participant_label <> btrim(participant_label)
       or participant_gender is null
       or participant_gender not in ('girl', 'boy')
       or token_hash is null
       or token_hash !~ '^[a-fA-F0-9]{64}$'
       or exists (
         select 1 from public.adventure_participants as existing
         where existing.session_id = p_session_id
           and lower(existing.label) = lower(participant_label)
       ) then
      raise exception 'Invalid player entry';
    end if;
    if slot_index = 0 and lower(token_hash) <> lower(session_row.child_token_hash) then
      raise exception 'The first player link does not match the adventure';
    end if;

    insert into public.adventure_participants (session_id, slot, label, gender, child_token_hash)
    values (p_session_id, slot_index, participant_label, participant_gender, lower(token_hash));
    slot_index := slot_index + 1;
  end loop;

  select array_agg(randomized.slot order by random())
    into shuffled_order
    from generate_series(0, session_row.participant_count - 1) as randomized(slot);

  update public.adventure_sessions
    set turn_order = shuffled_order,
        turn_position = 0,
        updated_at = now()
    where id = p_session_id
    returning * into session_row;

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.get_child_adventure(p_token text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  result jsonb;
  session_id uuid;
  participant_id uuid;
  participant_slot integer;
  participant_label text;
  participant_ready boolean;
  active_slot integer;
  active_turn_label text;
  effective_remaining bigint;
  elapsed_seconds bigint;
  v_now timestamptz := clock_timestamp();
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$'
     or p_connection is null or p_connection !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid player connection';
  end if;
  select jsonb_build_object('ended_by_parent', s.ended_by_parent,
                            'completed_by_players', s.completed_by_players)
    into result
    from public.adventure_participants as p
    join public.adventure_sessions as s on s.id = p.session_id
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and (s.ended_by_parent or s.completed_by_players);
  if found then
    return result;
  end if;
  perform public.lock_player_connection(p_token, p_connection, true);
  v_now := clock_timestamp();
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid story link';
  end if;

  select p.id, p.session_id, p.slot, p.label, p.ready_at is not null
    into participant_id, session_id, participant_slot, participant_label, participant_ready
    from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');

  if not found then
    raise exception 'Story link not found';
  end if;

  update public.adventure_participants as p
    set last_seen_at = v_now
    where p.id = participant_id
      and (p.last_seen_at is null or p.last_seen_at < v_now - interval '5 seconds');

  select * into session_row
    from public.adventure_sessions as s
    where s.id = session_id;

  if not found then
    raise exception 'Story link not found';
  end if;

  result := to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  if session_row.started and not session_row.paused and session_row.timer_updated_at is not null then
    elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))    ::bigint);
    effective_remaining := greatest(0, session_row.remaining_seconds - elapsed_seconds);
    if effective_remaining = 0 and not session_row.ended then
      update public.adventure_sessions
        set remaining_seconds = 0,
            paused = true,
            ended = session_row.chapter < session_row.chapter_count - 1,
            timer_updated_at = null,
            updated_at = now()
        where id = session_row.id
          and not ended
          and not paused
          and timer_updated_at = session_row.timer_updated_at
        returning * into session_row;
      if found then
        result := to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
      else
        select * into session_row from public.adventure_sessions where id = session_row.id;
        result := to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
      end if;
    else
      result := jsonb_set(result, '{remaining_seconds}', to_jsonb(effective_remaining), false);
    end if;
  end if;

  active_slot := session_row.turn_order[session_row.turn_position + 1];
  select p.label into active_turn_label
    from public.adventure_participants as p
    where p.session_id = session_row.id
      and p.slot = active_slot;
  result := jsonb_set(result, '{participant_slot}', to_jsonb(participant_slot), true);
  result := jsonb_set(result, '{participant_label}', to_jsonb(participant_label), true);
  result := jsonb_set(result, '{active_turn_slot}', to_jsonb(active_slot), true);
  result := jsonb_set(result, '{active_turn_label}', to_jsonb(coalesce(active_turn_label, 'Player ' || (active_slot + 1)::text)), true);
  result := jsonb_set(result, '{is_my_turn}', to_jsonb(participant_slot = active_slot), true);
  result := jsonb_set(result, '{participant_ready}', to_jsonb(participant_ready), true);

  return result;
end;
$$;

create or replace function public.child_mark_ready(p_token text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  participant_id uuid;
  session_id uuid;
  participant_slot integer;
  participant_label text;
  result jsonb;
begin
  perform public.lock_player_connection(p_token, p_connection, false);
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$' then
    raise exception 'Invalid story link';
  end if;

  select p.id, p.session_id, p.slot
    into participant_id, session_id, participant_slot
    from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if not found then
    raise exception 'Story link not found';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = session_id
    for update;
  if not found then
    raise exception 'Story link not found';
  end if;
  if session_row.ended or session_row.started then
    raise exception 'This adventure is no longer waiting for players';
  end if;
  if session_row.participant_count <= 1 then
    raise exception 'Ready check is only used for group adventures';
  end if;

  update public.adventure_participants as p
    set ready_at = coalesce(p.ready_at, now()),
        last_seen_at = now()
    where p.id = participant_id
    returning p.label into participant_label;

  result := to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  result := jsonb_set(result, '{participant_slot}', to_jsonb(participant_slot), true);
  result := jsonb_set(result, '{participant_label}', to_jsonb(participant_label), true);
  result := jsonb_set(result, '{participant_ready}', 'true'::jsonb, true);
  return result;
end;
$$;

create or replace function public.choose_child_option(p_token text, p_choice_index integer)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  session_id uuid;
  participant_slot integer;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$'
     or p_choice_index is null or p_choice_index not in (0, 1) then
    raise exception 'Invalid story choice';
  end if;

  select p.session_id, p.slot into session_id, participant_slot
    from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');

  if not found then
    raise exception 'Story link not found';
  end if;

  select * into session_row from public.adventure_sessions as s
    where s.id = session_id for update;

  if not found or session_row.ended or session_row.chapter >= session_row.chapter_count - 1 then
    raise exception 'This adventure is no longer accepting choices';
  end if;
  if session_row.turn_order[session_row.turn_position + 1] <> participant_slot then
    raise exception 'It is another player''s turn to choose';
  end if;

  if not session_row.started
     or session_row.remaining_seconds > session_row.chapter_count * 180 - ((session_row.chapter + 1) * 180) then
    raise exception 'This story moment needs three active minutes before the next choice';
  end if;

  update public.adventure_sessions
    set chapter = session_row.chapter + 1,
        last_choice_index = p_choice_index,
        started = true,
        ended = false,
        updated_at = now()
    where id = session_row.id
    returning * into session_row;

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.set_child_timer(
  p_token text,
  p_remaining_seconds bigint,
  p_paused boolean,
  p_connection text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  session_id uuid;
  result jsonb;
  effective_remaining bigint;
  elapsed_seconds bigint;
  v_now timestamptz := clock_timestamp();
begin
  perform public.lock_player_connection(p_token, p_connection, false);
  v_now := clock_timestamp();
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$'
     or p_remaining_seconds is null or p_remaining_seconds < 0
     or p_paused is null then
    raise exception 'Invalid timer update';
  end if;

  select p.session_id into session_id
    from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');

  if not found then
    raise exception 'Story link not found';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = session_id
    for update;

  if not found then
    raise exception 'Story link not found';
  end if;

  if p_remaining_seconds > session_row.chapter_count * 180 then
    raise exception 'Invalid timer update';
  end if;

  if session_row.ended then
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;
  if session_row.image_safety_paused and not p_paused then
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;
  if session_row.participant_count > 1 and not session_row.started then
    raise exception 'Wait for the Game Master to start the group adventure';
  end if;

  -- The client can pause or resume the timer, but server timestamps determine elapsed time.
  if session_row.started and not session_row.paused and session_row.timer_updated_at is not null then
    elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::integer);
    effective_remaining := greatest(0, session_row.remaining_seconds - elapsed_seconds);
  else
    effective_remaining := session_row.remaining_seconds;
  end if;

  if effective_remaining = 0 then
    update public.adventure_sessions
      set remaining_seconds = 0,
          started = true,
          paused = true,
          ended = session_row.chapter < session_row.chapter_count - 1,
          timer_updated_at = null,
          updated_at = now()
      where id = session_row.id
      returning * into session_row;
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;

  if session_row.started and not session_row.paused and session_row.timer_updated_at is not null and not p_paused
      and not (session_row.discussion_complete and session_row.challenge is not null and not session_row.challenge_solved) then
    result := to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
    return jsonb_set(result, '{remaining_seconds}', to_jsonb(effective_remaining), false);
  end if;

  update public.adventure_sessions
    set remaining_seconds = effective_remaining,
        started = true,
        paused = p_paused,
        timer_updated_at = case when p_paused or (session_row.discussion_complete and session_row.challenge is not null and not session_row.challenge_solved)
          then null else v_now end,
        updated_at = now()
    where id = session_row.id
    returning * into session_row;

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.parent_set_timer(
  p_session_id uuid,
  p_remaining_seconds bigint,
  p_paused boolean,
  p_allow_early boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  effective_remaining bigint;
  elapsed_seconds bigint;
  ready_count integer;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null or p_session_id is null or
     p_remaining_seconds is null or p_remaining_seconds < 0 or
     p_paused is null or p_allow_early is null then
    raise exception 'Invalid Game Master timer update';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = p_session_id
      and s.parent_id = auth.uid()
    for update;
  if not found then
    raise exception 'Adventure not found';
  end if;
  if p_remaining_seconds > session_row.chapter_count * 180 then
    raise exception 'Invalid timer update';
  end if;
  if session_row.ended then
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;
  if session_row.image_safety_paused and not p_paused then
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;

  if not session_row.started and not p_paused and
     session_row.participant_count > 1 and not p_allow_early then
    select count(*) into ready_count
      from public.adventure_participants as p
      where p.session_id = session_row.id
        and p.ready_at is not null;
    if ready_count <> session_row.participant_count then
      raise exception 'Wait until every player is ready, or use the Game Master early-start override';
    end if;
  end if;

  effective_remaining := session_row.remaining_seconds;
  if session_row.started and not session_row.paused and session_row.timer_updated_at is not null then
    elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::bigint);
    effective_remaining := greatest(0, session_row.remaining_seconds - elapsed_seconds);
  end if;
  if effective_remaining = 0 then
    update public.adventure_sessions
      set remaining_seconds = 0,
          started = true,
          paused = true,
          ended = session_row.chapter < session_row.chapter_count - 1,
          timer_updated_at = null,
          updated_at = now()
      where id = session_row.id
      returning * into session_row;
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;

  if session_row.started and not session_row.paused and
     session_row.timer_updated_at is not null and not p_paused and
     not (session_row.discussion_complete and session_row.challenge is not null and not session_row.challenge_solved) then
    return jsonb_set(
      to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at',
      '{remaining_seconds}',
      to_jsonb(effective_remaining),
      false
    );
  end if;

  update public.adventure_sessions
    set remaining_seconds = effective_remaining,
        started = true,
        paused = p_paused,
        timer_updated_at = case when p_paused or (session_row.discussion_complete and session_row.challenge is not null and not session_row.challenge_solved)
          then null else v_now end,
        updated_at = now()
    where id = session_row.id
    returning * into session_row;

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.parent_complete_discussion(p_session_id uuid, p_expected_chapter bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  remaining bigint;
  v_now timestamptz;
begin
  if auth.uid() is null or p_session_id is null or p_expected_chapter is null or p_expected_chapter < 0 then
    raise exception 'Invalid discussion request';
  end if;
  select * into session_row from public.adventure_sessions
    where id = p_session_id and parent_id = auth.uid() for update;
  if not found or session_row.ended or not session_row.started or session_row.chapter <> p_expected_chapter then
    raise exception 'This discussion is no longer active';
  end if;
  v_now := clock_timestamp();
  remaining := session_row.remaining_seconds;
  if not session_row.paused and session_row.timer_updated_at is not null then
    remaining := greatest(0, remaining -
      greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::bigint));
  end if;
  if session_row.discussion_complete then
    return jsonb_set(to_jsonb(session_row), '{remaining_seconds}', to_jsonb(remaining), false);
  end if;
  if remaining = 0 and session_row.chapter < session_row.chapter_count - 1 then
    raise exception 'The adventure timer has ended';
  end if;
  update public.adventure_sessions
    set discussion_complete = true,
        remaining_seconds = remaining,
        paused = case when remaining = 0 then true else paused end,
        timer_updated_at = case
          when paused or remaining = 0 or (challenge is not null and not challenge_solved) then null
          else v_now end,
        updated_at = now()
    where id = session_row.id returning * into session_row;
  return to_jsonb(session_row);
end;
$$;

revoke all on function public.parent_complete_discussion(uuid, bigint) from public, anon, authenticated;
grant execute on function public.parent_complete_discussion(uuid, bigint) to authenticated;

create or replace function public.parent_unlock_next_choice(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  effective_remaining bigint;
  elapsed_seconds bigint;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null or p_session_id is null then
    raise exception 'Game Master authentication required';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = p_session_id
      and s.parent_id = auth.uid()
    for update;

  if not found then
    raise exception 'Adventure not found';
  end if;
  if session_row.ended or session_row.chapter >= session_row.chapter_count - 1 then
    raise exception 'This adventure has no next choice to unlock';
  end if;
  if not session_row.started then
    raise exception 'Start the adventure timer before unlocking a choice';
  end if;
  if not session_row.discussion_complete then
    raise exception 'Finish the discussion before unlocking a choice';
  end if;

  effective_remaining := session_row.remaining_seconds;
  if session_row.started and not session_row.paused and session_row.timer_updated_at is not null then
    elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::integer);
    effective_remaining := greatest(0, session_row.remaining_seconds - elapsed_seconds);
  end if;
  if effective_remaining = 0 then
    raise exception 'The adventure timer has ended';
  end if;

  if session_row.choice_override then
    return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  end if;

  update public.adventure_sessions
    set choice_override = true,
        updated_at = now()
    where id = session_row.id
    returning * into session_row;

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.parent_save_discussion_note(p_session_id uuid, p_chapter bigint, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
begin
  if auth.uid() is null or p_session_id is null then
    raise exception 'Game Master authentication required';
  end if;
  if p_chapter is null or p_chapter < 0 or p_note is null or char_length(p_note) > 500 then
    raise exception 'Invalid discussion note';
  end if;
  select * into session_row from public.adventure_sessions
    where id = p_session_id and parent_id = auth.uid() for update;
  if not found then
    raise exception 'Adventure not found';
  end if;
  if session_row.ended_by_parent or p_chapter > session_row.chapter then
    raise exception 'This chapter is no longer available for notes';
  end if;
  update public.adventure_sessions
    set discussion_notes = case when btrim(p_note) = '' then discussion_notes - p_chapter::text
      else jsonb_set(discussion_notes, array[p_chapter::text], to_jsonb(p_note), true) end,
      updated_at = now()
    where id = p_session_id
    returning * into session_row;
  return jsonb_build_object('chapter', p_chapter, 'current_chapter', session_row.chapter);
end;
$$;

create or replace function public.parent_end_adventure(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  effective_remaining bigint;
  elapsed_seconds bigint;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null or p_session_id is null then
    raise exception 'Game Master authentication required';
  end if;

  perform p.id
    from public.adventure_participants as p
    join public.adventure_sessions as s on s.id = p.session_id
    where p.session_id = p_session_id and s.parent_id = auth.uid()
    order by p.slot
    for update of p;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = p_session_id
      and s.parent_id = auth.uid()
    for update;

  if not found then
    raise exception 'Adventure not found';
  end if;
  if not session_row.ended_by_parent and not session_row.completed_by_players then
    effective_remaining := session_row.remaining_seconds;
    if session_row.started and not session_row.paused and session_row.timer_updated_at is not null then
      elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::integer);
      effective_remaining := greatest(0, session_row.remaining_seconds - elapsed_seconds);
    end if;

    update public.adventure_sessions
      set ended = true,
          ended_by_parent = true,
          paused = true,
          remaining_seconds = effective_remaining,
          choice_override = false,
          timer_updated_at = null,
          updated_at = now()
      where id = session_row.id
      returning * into session_row;
  end if;
  update public.adventure_participants
    set revoked_connection_hash = coalesce(connection_hash, revoked_connection_hash),
        connection_hash = null, connection_expires_at = null, last_seen_at = null
    where session_id = session_row.id;

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.advance_ai_child_option(
  p_token text,
  p_expected_chapter bigint,
  p_choice_index integer,
  p_generated_story jsonb,
  p_connection text,
  p_parent_id uuid,
  p_expected_challenge_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  session_id uuid;
  participant_slot integer;
  participant_label text;
  next_chapter jsonb;
  active_slot integer;
  active_turn_label text;
  next_turn_order integer[];
  next_turn_position integer;
  result jsonb;
  effective_remaining bigint;
  elapsed_seconds bigint;
  unlock_at bigint;
  v_now timestamptz := clock_timestamp();
begin
  if p_parent_id is null then
    perform public.lock_player_connection(p_token, p_connection, false);
  end if;
  v_now := clock_timestamp();
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$'
     or p_expected_chapter is null or p_expected_chapter < 0
     or p_choice_index is null or p_choice_index not in (0, 1)
     or p_generated_story is null or jsonb_typeof(p_generated_story) <> 'object' then
    raise exception 'Invalid AI story choice';
  end if;

  if jsonb_typeof(p_generated_story->'chapters') is distinct from 'array' then
    raise exception 'Invalid generated adventure';
  end if;
  select p.session_id, p.slot, p.label into session_id, participant_slot, participant_label
    from public.adventure_participants as p
    where p.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');

  if not found then
    raise exception 'Story link not found';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.id = session_id
    for update;

  if not found or session_row.ended or session_row.chapter >= session_row.chapter_count - 1 or not session_row.started then
    raise exception 'This adventure is no longer accepting choices';
  end if;
  if session_row.image_safety_paused then
    raise exception 'Resume the safety-paused timer before choosing again';
  end if;
  if not session_row.discussion_complete then
    raise exception 'Wait for the Game Master to finish the discussion';
  end if;
  if p_parent_id is not null and session_row.parent_id <> p_parent_id then
    raise exception 'Game Master does not own this adventure';
  end if;
  if session_row.chapter <> p_expected_chapter then
    raise exception 'The adventure changed before this choice was saved. Please refresh and try again';
  end if;
  if session_row.challenge->>'id' is distinct from p_expected_challenge_id::text then
    raise exception 'The chapter challenge changed before this choice was saved';
  end if;
  if session_row.turn_order[session_row.turn_position + 1] <> participant_slot then
    raise exception 'It is another player''s turn to choose';
  end if;
  if session_row.challenge is not null and not session_row.challenge_solved then
    raise exception 'Solve the chapter challenge before choosing';
  end if;
  if jsonb_array_length(p_generated_story->'chapters') < session_row.chapter + 2
     or jsonb_array_length(p_generated_story->'chapters') > session_row.chapter_count then
    raise exception 'Invalid generated adventure';
  end if;

  next_chapter := p_generated_story->'chapters'->((session_row.chapter + 1)::integer);
  if jsonb_typeof(next_chapter) is distinct from 'object' then
    raise exception 'Invalid generated story chapter';
  end if;
  if jsonb_typeof(next_chapter->'choices') is distinct from 'array' then
    raise exception 'Invalid generated story chapter';
  end if;
  if jsonb_array_length(next_chapter->'choices') <> 2 then
    raise exception 'Invalid generated story chapter';
  end if;

  if not session_row.paused and session_row.timer_updated_at is not null then
    elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::integer);
    effective_remaining := greatest(0, session_row.remaining_seconds - elapsed_seconds);
  else
    effective_remaining := session_row.remaining_seconds;
  end if;
  unlock_at := session_row.chapter_count * 180 - ((session_row.chapter + 1) * 180);
  if effective_remaining = 0 then
    raise exception 'The adventure timer has ended';
  end if;
  if effective_remaining > unlock_at and not session_row.choice_override then
    raise exception 'This story moment needs three active minutes before the next choice';
  end if;
  if session_row.choice_override then
    effective_remaining := least(effective_remaining, unlock_at);
  end if;

  next_turn_position := session_row.turn_position + 1;
  next_turn_order := session_row.turn_order;
  if next_turn_position >= session_row.participant_count then
    select array_agg(randomized.slot order by random())
      into next_turn_order
      from generate_series(0, session_row.participant_count - 1) as randomized(slot);
    next_turn_position := 0;
  end if;

  update public.adventure_sessions
    set chapter = session_row.chapter + 1,
        discussion_complete = false,
        last_choice_index = p_choice_index,
        choice_override = false,
        turn_order = next_turn_order,
        turn_position = next_turn_position,
        generated_story = p_generated_story,
        remaining_seconds = effective_remaining,
        timer_updated_at = case when session_row.paused then null else v_now end,
        updated_at = now()
    where id = session_row.id
    returning * into session_row;

  select * into session_row from public.adventure_sessions where id = session_row.id;
  result := to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
  active_slot := session_row.turn_order[session_row.turn_position + 1];
  select p.label into active_turn_label
    from public.adventure_participants as p
    where p.session_id = session_row.id
      and p.slot = active_slot;
  result := jsonb_set(result, '{participant_slot}', to_jsonb(participant_slot), true);
  result := jsonb_set(result, '{participant_label}', to_jsonb(participant_label), true);
  result := jsonb_set(result, '{active_turn_slot}', to_jsonb(active_slot), true);
  result := jsonb_set(result, '{active_turn_label}', to_jsonb(coalesce(active_turn_label, 'Player ' || (active_slot + 1)::text)), true);
  result := jsonb_set(result, '{is_my_turn}', to_jsonb(participant_slot = active_slot), true);
  return result;
end;
$$;

create or replace function public.pause_timer_after_image_rejection(
  p_session_id uuid, p_expected_chapter bigint, p_expected_story jsonb
)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  effective_remaining bigint;
  elapsed_seconds bigint;
  v_now timestamptz;
begin
  select * into session_row from public.adventure_sessions
    where id = p_session_id for update;
  if not found or session_row.chapter is distinct from p_expected_chapter or
      session_row.generated_story is distinct from p_expected_story or
      not session_row.started or session_row.ended then
    return 'changed';
  end if;
  v_now := clock_timestamp();
  effective_remaining := session_row.remaining_seconds;
  if not session_row.paused and session_row.timer_updated_at is not null then
    elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - session_row.timer_updated_at)))::bigint);
    effective_remaining := greatest(0, effective_remaining - elapsed_seconds);
  end if;
  if effective_remaining = 0 then
    update public.adventure_sessions set remaining_seconds = 0, paused = true,
      ended = session_row.chapter < session_row.chapter_count - 1,
      timer_updated_at = null, updated_at = now()
      where id = session_row.id;
    return 'expired';
  end if;
  update public.adventure_sessions set remaining_seconds = effective_remaining, paused = true,
    image_safety_paused = true, timer_updated_at = null, updated_at = now()
    where id = session_row.id;
  return 'paused';
end;
$$;

create or replace function public.resume_image_safety_timer(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
begin
  select * into session_row from public.adventure_sessions where id = p_session_id for update;
  if not found or not session_row.image_safety_paused or not session_row.paused or
      not session_row.started or session_row.ended or session_row.remaining_seconds <= 0 then
    raise exception 'The safety-paused timer is no longer available to resume';
  end if;
  update public.adventure_sessions set paused = false, image_safety_paused = false,
    timer_updated_at = case when session_row.discussion_complete and session_row.challenge is not null and not session_row.challenge_solved
      then null else clock_timestamp() end,
    updated_at = now()
    where id = session_row.id returning * into session_row;
  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash' - 'timer_updated_at';
end;
$$;

create or replace function public.child_resume_image_safety_timer(p_token text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  participant_id uuid;
  session_id uuid;
begin
  participant_id := public.lock_player_connection(p_token, p_connection, false);
  select p.session_id into session_id from public.adventure_participants p where p.id = participant_id;
  if not found then raise exception 'Player not found'; end if;
  return public.resume_image_safety_timer(session_id);
end;
$$;

create or replace function public.parent_resume_image_safety_timer(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.adventure_sessions where id = p_session_id and parent_id = auth.uid()
  ) then raise exception 'Adventure not found'; end if;
  return public.resume_image_safety_timer(p_session_id);
end;
$$;

revoke all on function public.pause_timer_after_image_rejection(uuid, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.pause_timer_after_image_rejection(uuid, bigint, jsonb) to service_role;
revoke all on function public.resume_image_safety_timer(uuid) from public, anon, authenticated;
revoke all on function public.child_resume_image_safety_timer(text, text) from public, anon, authenticated;
revoke all on function public.parent_resume_image_safety_timer(uuid) from public, anon, authenticated;
grant execute on function public.child_resume_image_safety_timer(text, text) to anon, authenticated;
grant execute on function public.parent_resume_image_safety_timer(uuid) to authenticated;

revoke all on function public.get_child_adventure(text, text) from public, anon, authenticated;
revoke all on function public.child_mark_ready(text, text) from public, anon, authenticated;
revoke all on function public.choose_child_option(text, integer) from public, anon, authenticated;
revoke all on function public.set_child_timer(text, bigint, boolean, text) from public, anon, authenticated;
revoke all on function public.parent_set_timer(uuid, bigint, boolean, boolean) from public, anon, authenticated;
revoke all on function public.parent_unlock_next_choice(uuid) from public, anon, authenticated;
revoke all on function public.parent_end_adventure(uuid) from public, anon, authenticated;
revoke all on function public.parent_save_discussion_note(uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.parent_create_adventure_participants(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.advance_ai_child_option(text, bigint, integer, jsonb, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_child_adventure(text, text) to anon, authenticated;
grant execute on function public.child_mark_ready(text, text) to anon, authenticated;
grant execute on function public.set_child_timer(text, bigint, boolean, text) to anon, authenticated;
grant execute on function public.parent_set_timer(uuid, bigint, boolean, boolean) to authenticated;
grant execute on function public.parent_unlock_next_choice(uuid) to authenticated;
grant execute on function public.parent_end_adventure(uuid) to authenticated;
grant execute on function public.parent_save_discussion_note(uuid, bigint, text) to authenticated;
grant execute on function public.parent_create_adventure_participants(uuid, jsonb) to authenticated;
grant execute on function public.advance_ai_child_option(text, bigint, integer, jsonb, text, uuid, uuid) to service_role;

create or replace function public.touch_adventure_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists adventure_sessions_touch_updated_at on public.adventure_sessions;
create trigger adventure_sessions_touch_updated_at
  before update on public.adventure_sessions
  for each row execute function public.touch_adventure_updated_at();
