-- Apply after the existing Game Mode upgrades. Story Mode codes are unchanged.
begin;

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

revoke all on function public.game_create_join_code(uuid, integer, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.game_create_join_code(uuid, integer, text, text, text, text)
  to authenticated;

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

delete from public.game_join_codes as c using public.game_players as p, public.game_sessions as s
  where c.player_id = p.id and p.session_id = s.id
    and (s.ended or s.state->>'phase' = 'finished');

commit;
