-- Public addresses for each event's boards: /e/<public_slug>/board, /tv and /me/<squad>.
-- Lets any number of events (and clubs) run live boards from the one hosted app.

alter table public.events add column if not exists public_slug text;
alter table public.events drop constraint if exists events_public_slug_shape;
alter table public.events add constraint events_public_slug_shape
  check (public_slug is null or (public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(public_slug) between 3 and 40));
create unique index if not exists events_public_slug_key on public.events (public_slug) where public_slug is not null;

grant select (public_slug) on public.events to authenticated;
grant update (public_slug) on public.events to authenticated;

-- Anyone may turn a public address into its event id (the boards' files are public by id anyway).
create or replace function public.event_by_slug(p_slug text)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.id from public.events e where e.public_slug = lower(trim(p_slug));
$$;
revoke all on function public.event_by_slug(text) from public;
grant execute on function public.event_by_slug(text) to anon, authenticated;
