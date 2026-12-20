create table if not exists public.adventure_teamwork_clues (
  session_id uuid not null references public.adventure_sessions (id) on delete cascade,
  challenge_id uuid not null,
  slot integer not null check (slot between 0 and 19),
  clue_number integer not null check (clue_number between 1 and 9),
  primary key (session_id, challenge_id, slot)
);

alter table public.adventure_teamwork_clues
  drop constraint if exists adventure_teamwork_clues_clue_number_check,
  add constraint adventure_teamwork_clues_clue_number_check check (clue_number between 1 and 9);

alter table public.adventure_teamwork_clues enable row level security;
revoke all on public.adventure_teamwork_clues from public, anon, authenticated;

create or replace function public.prepare_teamwork_challenge()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  challenge_id uuid := gen_random_uuid();
  slot_number integer;
  clue integer;
  total integer := 0;
  options text[];
begin
  if new.generated_story is null then return new; end if;
  if tg_op = 'UPDATE' and not (
      (new.chapter = 0 and not new.started and
       (new.generated_story is distinct from old.generated_story or
        new.challenge_count is distinct from old.challenge_count or
        new.challenge_source is distinct from old.challenge_source))
      or (new.chapter = old.chapter + 1 and new.generated_story is distinct from old.generated_story)
    ) then return new; end if;

  select * into session_row from public.adventure_sessions where id = new.id;
  if not session_row.teamwork_challenges or session_row.participant_count < 2 or
      session_row.challenge is null or session_row.challenge->>'source' <> 'builtin' or
      session_row.challenge->>'status' <> 'ready' then return new; end if;

  for slot_number in 0..session_row.participant_count - 1 loop
    clue := 1 + floor(random() * case session_row.difficulty when 'easy' then 2 when 'hard' then 9 else 3 end)::integer;
    total := total + clue;
    insert into public.adventure_teamwork_clues (session_id, challenge_id, slot, clue_number)
      values (new.id, challenge_id, slot_number, clue);
  end loop;
  select array_agg(value order by random()) into options
    from unnest(array[total::text, (total - 1)::text, (total + 1)::text]) as value;
  update public.adventure_challenge_answers
    set correct_index = array_position(options, total::text) - 1
    where session_id = new.id and chapter = new.chapter;
  if not found then raise exception 'The teamwork challenge answer is unavailable'; end if;
  update public.adventure_sessions
    set challenge = jsonb_build_object(
      'id', challenge_id, 'source', 'teamwork', 'status', 'ready',
      'question', case session_row.story_language
        when 'mi' then
        'Kei ia kaitākaro tētahi tau huna. Tāpirihia ngā tau katoa. He aha te tapeke?'
        when 'vi' then
        'Mỗi người chơi có một con số bí mật. Cộng các số của mọi người lại. Tổng là bao nhiêu?'
        when 'fr' then 'Chaque joueur a un nombre secret. Additionnez-les tous. Quel est le total ?'
        when 'es' then 'Cada jugador tiene un número secreto. Súmenlos todos. ¿Cuál es el total?'
        when 'it' then 'Ogni giocatore ha un numero segreto. Sommateli tutti. Qual è il totale?'
        else 'Each player has a private number. Add everyone''s numbers together. What is the total?' end,
      'options', to_jsonb(options)) ||
      case when session_row.story_language in ('vi', 'mi', 'fr', 'es', 'it') then jsonb_build_object('english',
        jsonb_build_object('question', 'Each player has a private number. Add everyone''s numbers together. What is the total?',
          'options', to_jsonb(options))) else '{}'::jsonb end
    where id = new.id;
  return new;
end;
$$;

create or replace function public.clear_teamwork_clues()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  delete from public.adventure_teamwork_clues
    where session_id = new.id and
      (new.ended or new.challenge is null or new.challenge->>'id' is distinct from challenge_id::text
       or new.challenge->>'status' = 'skipped');
  return new;
end;
$$;

create or replace function public.child_get_teamwork_clue(
  p_token text, p_connection text, p_chapter bigint, p_challenge_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  participant_id uuid;
  clue integer;
begin
  if p_chapter is null or p_chapter < 0 or p_challenge_id is null then
    raise exception 'Invalid teamwork clue request';
  end if;
  participant_id := public.lock_player_connection(p_token, p_connection, false);
  select c.clue_number into clue
    from public.adventure_participants as p
    join public.adventure_sessions as s on s.id = p.session_id
    join public.adventure_teamwork_clues as c
      on c.session_id = s.id and c.slot = p.slot and c.challenge_id = p_challenge_id
    where p.id = participant_id and s.started and s.discussion_complete and not s.ended
      and s.chapter = p_chapter and s.challenge->>'id' = p_challenge_id::text
      and s.challenge->>'source' = 'teamwork' and s.challenge->>'status' = 'ready';
  if not found then raise exception 'This teamwork clue is no longer available'; end if;
  return jsonb_build_object('chapter', p_chapter, 'challenge_id', p_challenge_id, 'number', clue);
end;
$$;

revoke all on function public.prepare_teamwork_challenge() from public, anon, authenticated;
revoke all on function public.clear_teamwork_clues() from public, anon, authenticated;
revoke all on function public.child_get_teamwork_clue(text, text, bigint, uuid) from public, anon, authenticated;
grant execute on function public.child_get_teamwork_clue(text, text, bigint, uuid) to anon, authenticated;

drop trigger if exists zz_prepare_teamwork_challenge on public.adventure_sessions;
create trigger zz_prepare_teamwork_challenge
  after insert or update of generated_story, challenge_count, challenge_source on public.adventure_sessions
  for each row execute function public.prepare_teamwork_challenge();
drop trigger if exists clear_teamwork_clues on public.adventure_sessions;
create trigger clear_teamwork_clues after update of challenge, ended on public.adventure_sessions
  for each row execute function public.clear_teamwork_clues();
