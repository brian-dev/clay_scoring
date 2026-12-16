-- Wiring between the database and the build-standings Edge Function on Supabase.
--
-- The database keeps the shared secret it sends with each build request, generated here
-- so it never has to be copied by hand. build-standings checks callers against it with
-- check_standings_secret, which only the service role may run. (Local development can
-- still set STANDINGS_SECRET on the function instead.)
--
-- After deploying, store the function's URL once:
--   insert into private.settings (key, value)
--   values ('standings_function_url', 'https://<project-ref>.supabase.co/functions/v1/build-standings')
--   on conflict (key) do update set value = excluded.value;

-- pg_net lets request_standings_build call the function (available on Supabase).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
end $$;

insert into private.settings (key, value)
values ('standings_function_secret', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (key) do nothing;

create or replace function public.check_standings_secret(p_secret text)
returns boolean language sql stable security definer set search_path = private, public as $$
  select coalesce(p_secret, '') <> '' and exists (
    select 1 from private.settings s where s.key = 'standings_function_secret' and s.value = p_secret
  );
$$;

revoke execute on function public.check_standings_secret(text) from public, anon, authenticated;
grant execute on function public.check_standings_secret(text) to service_role;
