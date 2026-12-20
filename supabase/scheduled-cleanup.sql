-- Apply after cleanup-sessions.sql. The schedule and secrets are configured separately;
-- see README.md. Only the service role may call these functions.

create or replace function public.run_scheduled_adventure_cleanup()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.end_idle_adventures();
  delete from public.adventure_sessions
    where ended and updated_at < now() - interval '1 hour';
end;
$$;

create or replace function public.claim_scheduled_adventure_images()
returns table (session_id uuid, parent_id uuid, paths text[])
language sql
security definer
set search_path = ''
as $$
  select c.session_id, c.parent_id, c.paths
  from public.adventure_image_cleanup as c
  order by c.queued_at
  limit 20;
$$;

create or replace function public.finish_scheduled_adventure_images(p_session_id uuid, p_paths text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.adventure_image_cleanup as c
    set paths = array(select path from unnest(c.paths) as path where not (path = any(p_paths)))
    where c.session_id = p_session_id;
  delete from public.adventure_image_cleanup as c
    where c.session_id = p_session_id and cardinality(c.paths) = 0;
end;
$$;

revoke all on function public.run_scheduled_adventure_cleanup() from public, anon, authenticated;
revoke all on function public.claim_scheduled_adventure_images() from public, anon, authenticated;
revoke all on function public.finish_scheduled_adventure_images(uuid, text[]) from public, anon, authenticated;
grant execute on function public.run_scheduled_adventure_cleanup() to service_role;
grant execute on function public.claim_scheduled_adventure_images() to service_role;
grant execute on function public.finish_scheduled_adventure_images(uuid, text[]) to service_role;
