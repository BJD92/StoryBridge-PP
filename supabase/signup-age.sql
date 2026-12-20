-- Records each Game Master's date of birth and terms acceptance at sign-up, and enforces the 18+ rule on the server.
-- The date comes from the sign-up form (user metadata key "date_of_birth", YYYY-MM-DD).
-- Acceptance comes from the metadata key "accepted_terms_version" (the version of terms.html shown).
-- Both are copied into public.host_profiles, which users can read but not edit.
-- Accounts created without a valid date of birth, under 18, or without accepting the terms are rejected.
-- Existing accounts are not affected. This script can be reapplied.

create table if not exists public.host_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  date_of_birth date not null,
  created_at timestamptz not null default now()
);

alter table public.host_profiles add column if not exists terms_version text;
alter table public.host_profiles add column if not exists terms_accepted_at timestamptz;

alter table public.host_profiles enable row level security;

drop policy if exists "Users read their own profile" on public.host_profiles;
create policy "Users read their own profile" on public.host_profiles
  for select to authenticated using (user_id = auth.uid());

revoke all on public.host_profiles from anon, authenticated;
grant select on public.host_profiles to authenticated;

create or replace function public.signup_birth_date(p_value text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  parsed date;
begin
  if p_value is null or p_value !~ '^\d{4}-\d{2}-\d{2}$' then
    return null;
  end if;
  parsed := p_value::date;
  if parsed < date '1900-01-01' or parsed > current_date then
    return null;
  end if;
  return parsed;
exception when others then
  return null;
end;
$$;

create or replace function public.require_adult_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  born date := public.signup_birth_date(new.raw_user_meta_data ->> 'date_of_birth');
begin
  if born is null then
    raise exception 'A valid date of birth is required' using errcode = '22023';
  end if;
  if born > (current_date - interval '18 years')::date then
    raise exception 'Game Masters must be 18 or older' using errcode = '22023';
  end if;
  if coalesce(btrim(new.raw_user_meta_data ->> 'accepted_terms_version'), '') = '' then
    raise exception 'The terms and conditions must be accepted' using errcode = '22023';
  end if;
  return new;
end;
$$;

create or replace function public.save_signup_birth_date()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.host_profiles (user_id, date_of_birth, terms_version, terms_accepted_at)
  values (new.id, public.signup_birth_date(new.raw_user_meta_data ->> 'date_of_birth'),
    left(btrim(new.raw_user_meta_data ->> 'accepted_terms_version'), 40), now())
  on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.signup_birth_date(text) from public, anon, authenticated;
revoke all on function public.require_adult_signup() from public, anon, authenticated;
revoke all on function public.save_signup_birth_date() from public, anon, authenticated;

drop trigger if exists require_adult_signup on auth.users;
create trigger require_adult_signup
  before insert on auth.users
  for each row execute function public.require_adult_signup();

drop trigger if exists save_signup_birth_date on auth.users;
create trigger save_signup_birth_date
  after insert on auth.users
  for each row execute function public.save_signup_birth_date();

-- Fill in existing accounts that already have a date of birth in their metadata.
insert into public.host_profiles (user_id, date_of_birth)
select id, public.signup_birth_date(raw_user_meta_data ->> 'date_of_birth')
from auth.users
where public.signup_birth_date(raw_user_meta_data ->> 'date_of_birth') is not null
on conflict (user_id) do nothing;
