-- Run after ai.sql. Reviews are private until an administrator approves them.
create table if not exists public.site_reviews (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id) on delete cascade,
  first_name text not null,
  last_initial text not null,
  rating smallint not null check (rating between 1 and 5),
  comment text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  email_sent boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.site_reviews enable row level security;
revoke all on public.site_reviews from public, anon, authenticated;

alter table public.site_reviews
  add column if not exists reviewer_type text not null default 'host',
  alter column author_id drop not null,
  alter column first_name drop not null,
  alter column last_initial drop not null;
alter table public.site_reviews drop constraint if exists site_reviews_reviewer_identity_check;
alter table public.site_reviews add constraint site_reviews_reviewer_identity_check check (
  (reviewer_type = 'host' and author_id is not null and first_name is not null and last_initial is not null)
  or (reviewer_type = 'player' and author_id is null and first_name is null and last_initial is null)
);

create or replace function public.submit_site_review(
  p_author_id uuid, p_first_name text, p_last_initial text, p_rating integer, p_comment text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare review_id uuid;
begin
  if p_author_id is null or not exists (select 1 from auth.users where id = p_author_id) or
     p_first_name is null or length(btrim(p_first_name)) not between 1 and 50 or
     btrim(p_first_name) !~ '^[[:alpha:]][[:alpha:]'' -]*$' or
     p_last_initial is null or btrim(p_last_initial) !~ '^[[:alpha:]]$' or
     p_rating is null or p_rating not between 1 and 5 or
     p_comment is null or length(btrim(p_comment)) not between 1 and 1000 then
    raise exception 'Invalid review';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_author_id::text, 49126));
  if exists (select 1 from public.site_reviews
    where author_id = p_author_id and created_at > now() - interval '1 hour') then
    raise exception 'Please wait an hour before submitting another review';
  end if;
  insert into public.site_reviews (author_id, first_name, last_initial, rating, comment)
    values (p_author_id, btrim(p_first_name), upper(btrim(p_last_initial)), p_rating, btrim(p_comment))
    returning id into review_id;
  return jsonb_build_object('id', review_id);
end;
$$;

create or replace function public.mark_site_review_emailed(p_id uuid)
returns void language sql security definer set search_path = public, extensions as $$
  update public.site_reviews set email_sent = true where id = p_id;
$$;

create or replace function public.is_site_review_admin()
returns boolean language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from auth.users
    where id = auth.uid() and lower(email) = 'nexuslink@live.com.au'
      and email_confirmed_at is not null);
$$;

create table if not exists public.site_feedback_limits (
  author_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  submission_count integer not null default 1
);
alter table public.site_feedback_limits enable row level security;
revoke all on public.site_feedback_limits from public, anon, authenticated;

create or replace function public.claim_site_feedback(p_author_id uuid)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare current_count integer;
begin
  if p_author_id is null or not exists (select 1 from auth.users where id = p_author_id) then
    raise exception 'Invalid feedback author';
  end if;
  insert into public.site_feedback_limits (author_id) values (p_author_id)
  on conflict (author_id) do update set
    submission_count = case when site_feedback_limits.window_started_at <= now() - interval '1 hour'
      then 1 else site_feedback_limits.submission_count + 1 end,
    window_started_at = case when site_feedback_limits.window_started_at <= now() - interval '1 hour'
      then now() else site_feedback_limits.window_started_at end
  returning submission_count into current_count;
  return current_count <= 3;
end;
$$;

create table if not exists public.player_site_feedback_limits (
  player_id uuid primary key references public.adventure_participants(id) on delete cascade,
  window_started_at timestamptz not null default now(),
  submission_count integer not null default 1
);
alter table public.player_site_feedback_limits enable row level security;
revoke all on public.player_site_feedback_limits from public, anon, authenticated;

create or replace function public.claim_player_site_feedback(p_token text, p_connection text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  return 'unavailable';
end;
$$;

create table if not exists public.player_site_review_limits (
  player_id uuid primary key references public.adventure_participants(id) on delete cascade,
  last_submitted_at timestamptz not null default now()
);
alter table public.player_site_review_limits enable row level security;
revoke all on public.player_site_review_limits from public, anon, authenticated;

create or replace function public.submit_player_site_review(
  p_token text, p_connection text, p_rating integer, p_comment text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  return jsonb_build_object('status', 'unavailable');
end;
$$;

drop function if exists public.public_site_reviews();
create or replace function public.public_site_reviews()
returns table(reviewer_type text, first_name text, last_initial text, rating smallint, comment text, created_at timestamptz)
language sql stable security definer set search_path = public, extensions as $$
  select r.reviewer_type, r.first_name, r.last_initial, r.rating, r.comment, r.created_at
  from public.site_reviews r where r.status = 'approved'
  order by r.created_at desc limit 50;
$$;

drop function if exists public.admin_site_reviews();
create or replace function public.admin_site_reviews()
returns table(id uuid, reviewer_type text, first_name text, last_initial text, rating smallint, comment text,
  status text, email_sent boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not public.is_site_review_admin() then raise exception 'Administrator access required'; end if;
  return query select r.id, r.reviewer_type, r.first_name, r.last_initial, r.rating, r.comment,
    r.status, r.email_sent, r.created_at from public.site_reviews r
    order by (r.status = 'pending') desc, r.created_at desc limit 100;
end;
$$;

create or replace function public.moderate_site_review(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_site_review_admin() then raise exception 'Administrator access required'; end if;
  if p_status is null or p_status not in ('approved', 'rejected') then raise exception 'Invalid review status'; end if;
  update public.site_reviews set status = p_status where id = p_id;
  if not found then raise exception 'Review not found'; end if;
end;
$$;

revoke all on function public.submit_site_review(uuid, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.mark_site_review_emailed(uuid) from public, anon, authenticated;
revoke all on function public.claim_site_feedback(uuid) from public, anon, authenticated;
revoke all on function public.claim_player_site_feedback(text, text) from public, anon, authenticated, service_role;
revoke all on function public.submit_player_site_review(text, text, integer, text) from public, anon, authenticated, service_role;
revoke all on function public.is_site_review_admin() from public, anon, authenticated;
revoke all on function public.public_site_reviews() from public;
revoke all on function public.admin_site_reviews() from public, anon;
revoke all on function public.moderate_site_review(uuid, text) from public, anon;
grant execute on function public.submit_site_review(uuid, text, text, integer, text) to service_role;
grant execute on function public.mark_site_review_emailed(uuid) to service_role;
grant execute on function public.claim_site_feedback(uuid) to service_role;
grant execute on function public.is_site_review_admin() to authenticated;
grant execute on function public.public_site_reviews() to anon, authenticated;
grant execute on function public.admin_site_reviews() to authenticated;
grant execute on function public.moderate_site_review(uuid, text) to authenticated;
