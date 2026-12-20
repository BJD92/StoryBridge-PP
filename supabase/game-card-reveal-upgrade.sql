-- Allow the Game Master to skip a player waiting to draw a card.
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
  if not found or v_game.state->>'phase' not in ('roll', 'challenge', 'card') then
    raise exception 'Game turn is not available';
  end if;
  v_turn := (v_game.state->>'turn')::integer;
  v_count := jsonb_array_length(v_game.state->'players');
  v_name := v_game.state->'players'->v_turn->>'name';
  update public.game_sessions set state = (state - 'pendingCard') || jsonb_build_object(
    'turn', (v_turn + 1) % v_count, 'phase', 'roll', 'challenge', null,
    'turnReadyAt', floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 3000,
    'boostUsed', false, 'lastEvent', 'The Game Master skipped ' || v_name || '''s turn.'),
    revision = revision + 1 where id = p_session_id;
end;
$$;
