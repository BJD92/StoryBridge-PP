create table if not exists public.adventure_story_twists (
  session_id uuid primary key references public.adventure_sessions (id) on delete cascade,
  chapter bigint not null check (chapter >= 0),
  revision uuid not null default gen_random_uuid(),
  suggestion text not null check (char_length(btrim(suggestion)) between 1 and 500)
);

alter table public.adventure_story_twists enable row level security;
revoke all on public.adventure_story_twists from public, anon, authenticated;
grant select on public.adventure_story_twists to service_role;

create or replace function public.parent_set_story_twist(
  p_session_id uuid, p_chapter bigint, p_suggestion text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
  twist_row public.adventure_story_twists%rowtype;
begin
  if auth.uid() is null or p_session_id is null or p_chapter is null then
    raise exception 'Game Master authentication required';
  end if;
  select * into session_row from public.adventure_sessions as s
    where s.id = p_session_id and s.parent_id = auth.uid() for update;
  if not found then raise exception 'Adventure not found'; end if;
  if session_row.ended or not session_row.started or session_row.chapter <> p_chapter
      or session_row.chapter >= session_row.chapter_count - 1 then
    raise exception 'This story moment is no longer available for a twist';
  end if;
  if p_suggestion is null then
    delete from public.adventure_story_twists where session_id = p_session_id;
    return jsonb_build_object('applied', false, 'chapter', p_chapter);
  end if;
  if char_length(btrim(p_suggestion)) not between 1 and 500 then
    raise exception 'Invalid story twist';
  end if;
  insert into public.adventure_story_twists (session_id, chapter, revision, suggestion)
    values (p_session_id, p_chapter, gen_random_uuid(), btrim(p_suggestion))
    on conflict (session_id) do update
      set chapter = excluded.chapter, revision = excluded.revision, suggestion = excluded.suggestion
    returning * into twist_row;
  return jsonb_build_object('applied', true, 'chapter', p_chapter, 'suggestion', twist_row.suggestion);
end;
$$;

revoke all on function public.parent_set_story_twist(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.parent_set_story_twist(uuid, bigint, text) to authenticated;

create or replace function public.check_story_twist_revision()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  expected_revision text;
begin
  if new.chapter = old.chapter + 1 then
    select t.revision::text into expected_revision
      from public.adventure_story_twists as t
      where t.session_id = old.id and t.chapter = old.chapter;
    if new.generated_story->>'_story_twist_revision' is distinct from expected_revision then
      raise exception 'The Game Master changed the story twist while this chapter was being created. Please try again.';
    end if;
    new.generated_story := new.generated_story - '_story_twist_revision';
  end if;
  return new;
end;
$$;

create or replace function public.clear_story_twist()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if new.ended or (new.generated_story is distinct from old.generated_story and new.chapter <= old.chapter) then
    delete from public.adventure_story_twists where session_id = new.id;
  elsif new.chapter <> old.chapter then
    delete from public.adventure_story_twists where session_id = new.id and chapter <> new.chapter;
  end if;
  return new;
end;
$$;

revoke all on function public.check_story_twist_revision() from public, anon, authenticated;
revoke all on function public.clear_story_twist() from public, anon, authenticated;
drop trigger if exists check_story_twist_revision on public.adventure_sessions;
create trigger check_story_twist_revision before update of generated_story, chapter
  on public.adventure_sessions for each row execute function public.check_story_twist_revision();
drop trigger if exists clear_story_twist on public.adventure_sessions;
create trigger clear_story_twist after update of generated_story, chapter, ended
  on public.adventure_sessions for each row execute function public.clear_story_twist();
