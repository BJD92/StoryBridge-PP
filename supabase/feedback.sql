-- Optional thumbs up / thumbs down from each player at the end of an adventure.
-- Run after ai.sql. Safe to run again.
alter table public.adventure_participants
  add column if not exists feedback_rating smallint;

alter table public.adventure_participants
  drop constraint if exists adventure_participants_feedback_rating_check;
alter table public.adventure_participants
  add constraint adventure_participants_feedback_rating_check
  check (feedback_rating is null or feedback_rating in (-1, 1));

create or replace function public.child_submit_feedback(
  p_token text, p_connection text, p_rating integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_participant_id uuid;
begin
  if p_rating is null or p_rating not in (-1, 1) then raise exception 'Invalid feedback'; end if;
  v_participant_id := public.lock_player_connection(p_token, p_connection, false);
  update public.adventure_participants
    set feedback_rating = p_rating::smallint
    where id = v_participant_id;
  return jsonb_build_object('rating', p_rating);
end;
$$;

revoke all on function public.child_submit_feedback(text, text, integer) from public, anon, authenticated;
grant execute on function public.child_submit_feedback(text, text, integer) to anon, authenticated;
