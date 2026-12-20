create or replace function public.choose_child_option(p_token text, p_choice_index integer)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  session_row public.adventure_sessions%rowtype;
begin
  if p_token is null or p_token !~ '^[a-fA-F0-9]{64}$'
     or p_choice_index is null or p_choice_index not in (0, 1) then
    raise exception 'Invalid story choice';
  end if;

  select * into session_row
    from public.adventure_sessions as s
    where s.child_token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    for update;

  if not found or session_row.ended or session_row.chapter >= session_row.chapter_count - 1 then
    raise exception 'This adventure is no longer accepting choices';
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

  return to_jsonb(session_row) - 'parent_id' - 'child_token_hash';
end;
$$;

revoke all on function public.choose_child_option(text, integer) from public, anon, authenticated;
