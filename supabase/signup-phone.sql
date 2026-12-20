-- Copy optional signup numbers into Auth Phone without marking them verified.
-- Numbers use digits with the country code; Auth Phone enforces uniqueness.
-- Existing populated Phone fields and metadata are preserved. Safe to reapply.
begin;

lock table auth.users in share row exclusive mode;

drop trigger if exists copy_signup_phone_to_auth_phone on auth.users;
drop function if exists public.copy_signup_phone_to_auth_phone();
drop function if exists public.signup_phone_available(text);

create or replace function public.signup_phone_digits(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  supplied text := btrim(p_value);
  digits text;
begin
  if supplied is null or supplied = '' then
    return null;
  end if;
  digits := regexp_replace(supplied, '[^0-9]', '', 'g');
  if supplied like '00%' then
    digits := substr(digits, 3);
  end if;
  if length(digits) < 7 or length(digits) > 15 then
    raise exception 'Mobile numbers must contain 7 to 15 digits including the country code'
      using errcode = '22023';
  end if;
  return digits;
end;
$$;

create or replace function public.copy_signup_phone_to_auth_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if nullif(new.phone, '') is not null then
    return new;
  end if;
  if jsonb_typeof(new.raw_user_meta_data -> 'phone') not in ('string', 'null') then
    raise exception 'The optional mobile number must be text' using errcode = '22023';
  end if;
  new.phone := public.signup_phone_digits(new.raw_user_meta_data ->> 'phone');
  return new;
end;
$$;

revoke all on function public.signup_phone_digits(text) from public, anon, authenticated;
revoke all on function public.copy_signup_phone_to_auth_phone() from public, anon, authenticated;

do $$
begin
  if exists (
    select 1 from auth.users
    where nullif(phone, '') is null
      and jsonb_typeof(raw_user_meta_data -> 'phone') not in ('string', 'null')
  ) then
    raise exception 'Existing optional mobile numbers must be text before applying this upgrade'
      using errcode = '22023';
  end if;
  if exists (
    select 1
    from (
      select coalesce(nullif(phone, ''),
        public.signup_phone_digits(raw_user_meta_data ->> 'phone')) as number
      from auth.users
    ) candidates
    where number is not null
    group by number
    having count(*) > 1
  ) then
    raise exception 'Existing accounts have conflicting phone numbers; give them distinct numbers or remove optional numbers before applying this upgrade'
      using errcode = '23505';
  end if;
end;
$$;

update auth.users
set phone = public.signup_phone_digits(raw_user_meta_data ->> 'phone')
where nullif(phone, '') is null
  and nullif(btrim(raw_user_meta_data ->> 'phone'), '') is not null;

create trigger copy_signup_phone_to_auth_phone
  before insert on auth.users
  for each row execute function public.copy_signup_phone_to_auth_phone();

commit;
