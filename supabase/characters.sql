alter table public.adventure_participants
  add column if not exists character_name text,
  add column if not exists character_strength text,
  add column if not exists character_item text;

create or replace function public.save_adventure_character(
  p_session_id uuid, p_slot integer, p_name text, p_gender text, p_strength text, p_item text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
begin
  if p_session_id is null or p_slot is null or p_name is null or p_gender is null or
      p_strength is null or p_item is null or
      char_length(btrim(p_name)) not between 1 and 24 or p_gender not in ('girl', 'boy') or
      char_length(btrim(p_strength)) not between 1 and 80 or char_length(btrim(p_item)) not between 1 and 80 then
    raise exception 'Enter a name, appearance, strength and special item';
  end if;
  select * into session_row from public.adventure_sessions where id = p_session_id for update;
  if not found or not session_row.character_setup or session_row.characters_locked or
      session_row.started or session_row.ended then
    raise exception 'Character setup is no longer open';
  end if;
  if exists (select 1 from public.adventure_participants
      where session_id = p_session_id and slot <> p_slot
        and lower(character_name) = lower(btrim(p_name))) then
    raise exception 'Each character needs a different name';
  end if;
  update public.adventure_participants
    set character_name = btrim(p_name), gender = p_gender,
        character_strength = btrim(p_strength), character_item = btrim(p_item)
    where session_id = p_session_id and slot = p_slot;
  if not found then raise exception 'Player not found'; end if;
  return jsonb_build_object('saved', true, 'slot', p_slot);
end;
$$;

create or replace function public.child_save_character(
  p_token text, p_connection text, p_name text, p_gender text, p_strength text, p_item text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  participant_id uuid;
  participant public.adventure_participants%rowtype;
begin
  participant_id := public.lock_player_connection(p_token, p_connection, false);
  select * into participant from public.adventure_participants where id = participant_id;
  if not found then raise exception 'Player not found'; end if;
  return public.save_adventure_character(participant.session_id, participant.slot, p_name, p_gender, p_strength, p_item);
end;
$$;

create or replace function public.child_get_character(p_token text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  participant_id uuid;
  participant public.adventure_participants%rowtype;
begin
  participant_id := public.lock_player_connection(p_token, p_connection, false);
  select * into participant from public.adventure_participants where id = participant_id;
  if not found then raise exception 'Player not found'; end if;
  return jsonb_build_object('name', coalesce(participant.character_name, participant.label),
    'gender', participant.gender, 'strength', participant.character_strength, 'item', participant.character_item,
    'saved', participant.character_name is not null);
end;
$$;

create or replace function public.parent_save_character(
  p_session_id uuid, p_slot integer, p_name text, p_gender text, p_strength text, p_item text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from public.adventure_sessions where id = p_session_id and parent_id = auth.uid()
  ) then raise exception 'Adventure not found'; end if;
  return public.save_adventure_character(p_session_id, p_slot, p_name, p_gender, p_strength, p_item);
end;
$$;

create or replace function public.parent_lock_characters(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  participants jsonb;
  revision uuid := gen_random_uuid();
begin
  select * into session_row from public.adventure_sessions
    where id = p_session_id and parent_id = auth.uid() for update;
  if not found or not session_row.character_setup or session_row.characters_locked or session_row.started or session_row.ended or
      session_row.generated_story is not null then
    raise exception 'Character setup is no longer available';
  end if;
  if (select count(*) from public.adventure_participants where session_id = p_session_id
      and character_name is not null and character_strength is not null and character_item is not null)
      <> session_row.participant_count then
    raise exception 'Complete every character before generating the opening chapter';
  end if;
  select jsonb_agg(jsonb_build_object('name', character_name, 'gender', gender,
      'strength', character_strength, 'item', character_item) order by slot)
    into participants from public.adventure_participants where session_id = p_session_id;
  update public.adventure_sessions set characters_locked = true, characters_revision = revision,
    hero = participants->0->>'name', hero_gender = participants->0->>'gender'
    where id = p_session_id;
  return jsonb_build_object('participants', participants, 'revision', revision);
end;
$$;

drop function if exists public.parent_unlock_characters(uuid);
create or replace function public.parent_unlock_characters(p_session_id uuid, p_revision uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  update public.adventure_sessions set characters_locked = false, characters_revision = null
    where id = p_session_id and parent_id = auth.uid() and character_setup and characters_revision = p_revision
      and not started and not ended and generated_story is null;
  if not found then raise exception 'Characters cannot be unlocked for this adventure'; end if;
end;
$$;

create or replace function public.check_character_setup()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if tg_op = 'UPDATE' and new.character_setup and old.generated_story is null and new.generated_story is not null then
    if old.characters_revision is null or
        new.generated_story->>'_character_revision' is distinct from old.characters_revision::text then
      raise exception 'Character approval changed while the opening was being created. Please try again.';
    end if;
    new.generated_story := new.generated_story - '_character_revision';
  end if;
  if new.character_setup and
      ((new.generated_story is not null and not new.characters_locked) or
       (new.started and (not new.characters_locked or new.generated_story is null))) then
    raise exception 'Characters and the opening chapter must be ready first';
  end if;
  return new;
end;
$$;

revoke all on function public.save_adventure_character(uuid, integer, text, text, text, text) from public, anon, authenticated;
revoke all on function public.child_save_character(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.child_get_character(text, text) from public, anon, authenticated;
revoke all on function public.parent_save_character(uuid, integer, text, text, text, text) from public, anon, authenticated;
revoke all on function public.parent_lock_characters(uuid) from public, anon, authenticated;
revoke all on function public.parent_unlock_characters(uuid, uuid) from public, anon, authenticated;
revoke all on function public.check_character_setup() from public, anon, authenticated;
grant execute on function public.child_save_character(text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.child_get_character(text, text) to anon, authenticated;
grant execute on function public.parent_save_character(uuid, integer, text, text, text, text) to authenticated;
grant execute on function public.parent_lock_characters(uuid) to authenticated;
grant execute on function public.parent_unlock_characters(uuid, uuid) to authenticated;
drop trigger if exists check_character_setup on public.adventure_sessions;
create trigger check_character_setup before insert or update of started, generated_story, character_setup, characters_locked
  on public.adventure_sessions for each row execute function public.check_character_setup();
