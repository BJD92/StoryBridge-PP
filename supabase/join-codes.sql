create table if not exists public.adventure_join_codes (
  participant_id uuid primary key references public.adventure_participants (id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  encrypted_token text not null check (encrypted_token ~ '^[a-f0-9]{160}$'),
  token_iv text not null check (token_iv ~ '^[a-f0-9]{24}$'),
  expires_at timestamptz not null
);

alter table public.adventure_join_codes enable row level security;
revoke all on public.adventure_join_codes from public, anon, authenticated;

create table if not exists public.adventure_join_attempt_limit (
  id boolean primary key default true check (id),
  window_started_at timestamptz not null,
  attempts integer not null check (attempts >= 0)
);

alter table public.adventure_join_attempt_limit enable row level security;
revoke all on public.adventure_join_attempt_limit from public, anon, authenticated;

create or replace function public.parent_create_join_code(
  p_session_id uuid, p_slot integer, p_token_hash text,
  p_code_hash text, p_encrypted_token text, p_token_iv text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_participant_id uuid;
  v_expires_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Game Master authentication required';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$'
     or p_encrypted_token is null or p_encrypted_token !~ '^[a-f0-9]{160}$'
     or p_token_iv is null or p_token_iv !~ '^[a-f0-9]{24}$' then
    raise exception 'Invalid join code';
  end if;
  select p.id into v_participant_id
    from public.adventure_sessions as s
    join public.adventure_participants as p on p.session_id = s.id
    where s.id = p_session_id and s.parent_id = auth.uid()
      and not s.ended and not s.ended_by_parent
      and p.slot = p_slot and p.child_token_hash = p_token_hash
    for update of s, p;
  if not found then
    raise exception 'Active player not found';
  end if;
  v_expires_at := clock_timestamp() + interval '30 minutes';
  insert into public.adventure_join_codes
    (participant_id, code_hash, encrypted_token, token_iv, expires_at)
    values (v_participant_id, p_code_hash, p_encrypted_token, p_token_iv, v_expires_at)
    on conflict (participant_id) do update
      set code_hash = excluded.code_hash,
          encrypted_token = excluded.encrypted_token,
          token_iv = excluded.token_iv,
          expires_at = excluded.expires_at;
  return jsonb_build_object('expires_at', v_expires_at);
end;
$$;

create or replace function public.redeem_adventure_join_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_limit public.adventure_join_attempt_limit%rowtype;
  v_now timestamptz;
  v_encrypted_token text;
  v_token_iv text;
begin
  insert into public.adventure_join_attempt_limit (id, window_started_at, attempts)
    values (true, clock_timestamp(), 0) on conflict (id) do nothing;
  select * into v_limit from public.adventure_join_attempt_limit where id = true for update;
  v_now := clock_timestamp();
  if v_limit.window_started_at <= v_now - interval '1 minute' then
    update public.adventure_join_attempt_limit
      set window_started_at = v_now, attempts = 1 where id = true;
  elsif v_limit.attempts >= 60 then
    return jsonb_build_object('status', 'busy');
  else
    update public.adventure_join_attempt_limit set attempts = attempts + 1 where id = true;
  end if;
  if p_code is null or p_code !~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  delete from public.adventure_join_codes as c
    using public.adventure_participants as p, public.adventure_sessions as s
    where c.participant_id = p.id and p.session_id = s.id
      and c.code_hash = encode(extensions.digest(p_code, 'sha256'), 'hex')
      and c.expires_at > clock_timestamp()
      and not s.ended and not s.ended_by_parent
    returning c.encrypted_token, c.token_iv into v_encrypted_token, v_token_iv;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'ok', 'encrypted_token', v_encrypted_token, 'token_iv', v_token_iv);
end;
$$;

revoke all on function public.parent_create_join_code(uuid, integer, text, text, text, text) from public, anon, authenticated;
revoke all on function public.redeem_adventure_join_code(text) from public, anon, authenticated;
grant execute on function public.parent_create_join_code(uuid, integer, text, text, text, text) to authenticated;
grant execute on function public.redeem_adventure_join_code(text) to anon, authenticated;
