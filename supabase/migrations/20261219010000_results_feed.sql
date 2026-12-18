-- Results feed (decided by Brian, Dec 18, 2026): a club's finished events, for its own website.
--
-- * events.publish_results: "Show winners on our website". Off until an organizer turns it on.
-- * An event is in its club's feed while that is on, the event is locked (results final; archiving
--   locks too) and it isn't in Trash. Practices never are.
-- * The build-standings function writes the feed to the public `standings` bucket:
--     clubs/<organizations.slug>/results.json   (format: packages/core/src/resultsFeed.ts)
-- * Whenever what the feed shows may have changed, the trigger below asks for a rebuild. Events in
--   the feed go through a normal standings build first, so the feed always has the final scores.

alter table public.events add column publish_results boolean not null default false;
grant select (publish_results) on public.events to authenticated;
grant update (publish_results) on public.events to authenticated;

create or replace function public.in_results_feed(e public.events)
returns boolean language sql immutable set search_path = '' as $$
  select e.kind = 'event' and e.org_id is not null and e.publish_results and e.status = 'locked' and e.deleted_at is null;
$$;

-- Asks build-standings to rewrite one club's feed.
create or replace function public.request_results_feed(p_org uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare
  v_url text;
  v_secret text;
begin
  select value into v_url from private.settings where key = 'standings_function_url';
  select value into v_secret from private.settings where key = 'standings_function_secret';
  if p_org is null or v_url is null or to_regproc('net.http_post') is null then
    return; -- local/dev without pg_net
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url,
          jsonb_build_object('org_id', p_org),
          jsonb_build_object('Content-Type', 'application/json', 'x-standings-secret', coalesce(v_secret, ''));
end;
$$;

create or replace function public.events_results_feed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.in_results_feed(new) then
    perform public.request_standings_build(new.id); -- ends by rewriting the feed
  elsif public.in_results_feed(old) then
    perform public.request_results_feed(old.org_id);
  end if;
  return new;
end;
$$;
create trigger events_results_feed
  after update of publish_results, status, deleted_at, name, event_date, venue, public_slug, adult_name_format, tie_break, team_best_n
  on public.events for each row execute function public.events_results_feed();

-- The feed carries the club's name.
create or replace function public.org_results_feed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.events e where e.org_id = new.id and public.in_results_feed(e)) then
    perform public.request_results_feed(new.id);
  end if;
  return new;
end;
$$;
create trigger organizations_results_feed after update of name on public.organizations
  for each row when (old.name is distinct from new.name) execute function public.org_results_feed();

revoke all on function public.in_results_feed(public.events), public.request_results_feed(uuid), public.events_results_feed(),
  public.org_results_feed() from public, anon, authenticated;
