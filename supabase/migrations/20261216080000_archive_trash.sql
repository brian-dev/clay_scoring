-- Archive, Trash and permanent delete for events and practices (practices are events with
-- kind = 'practice', so one design covers both).
--
-- * Archive: off the organizer's / coach's list, read-only, scoring closed. Archiving locks the
--   event (results final). The public board keeps showing the final results, and an archived
--   practice still counts in season stats. Restoring keeps it locked.
-- * Trash: "delete" moves it to Trash for 30 days. While there it's treated as gone: its public
--   board files are removed, its address is held (not reusable) and a practice drops out of
--   season stats. Restoring rebuilds the board.
-- * Purge: after 30 days a nightly job removes it for good (rows cascade; the build-standings
--   function removes its storage files). "Delete forever now" does the same on request.
-- Whoever can edit the event may do all of this: its organizers; for practices, any coach or
-- board member (has_role already counts coaches as organizers of practices).

alter table public.events
  add column if not exists archived_at timestamptz,
  add column if not exists deleted_at timestamptz;

-- Readable by whoever can read the event; changed only through the functions below.
grant select (archived_at, deleted_at) on public.events to authenticated;

create index if not exists events_deleted_at_idx on public.events (deleted_at) where deleted_at is not null;

-- ---------------------------------------------------------------------------
-- Closed events: no joining, no scoring, no confirmations or disputes
-- ---------------------------------------------------------------------------
create or replace function public.refuse_closed_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v public.events;
begin
  select * into v from public.events e where e.id = new.event_id;
  if v.deleted_at is not null then
    raise exception 'This event was deleted.' using errcode = '42501';
  end if;
  if v.archived_at is not null then
    raise exception 'This event is archived. An organizer can restore it.' using errcode = '42501';
  end if;
  if tg_table_name <> 'staff' and v.status = 'locked' then
    raise exception 'Results for this event are locked, so scores can''t change.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists staff_refuse_closed on public.staff;
create trigger staff_refuse_closed before insert or update on public.staff
  for each row execute function public.refuse_closed_event();
drop trigger if exists score_events_refuse_closed on public.score_events;
create trigger score_events_refuse_closed before insert on public.score_events
  for each row execute function public.refuse_closed_event();
drop trigger if exists confirmations_refuse_closed on public.station_confirmations;
create trigger confirmations_refuse_closed before insert or update on public.station_confirmations
  for each row execute function public.refuse_closed_event();
drop trigger if exists disputes_refuse_closed on public.disputes;
create trigger disputes_refuse_closed before insert on public.disputes
  for each row execute function public.refuse_closed_event();

-- An archived event stays locked until it's restored from the archive.
create or replace function public.archived_stays_locked()
returns trigger language plpgsql as $$
begin
  if new.archived_at is not null and new.status <> 'locked' then
    raise exception 'Restore it from the archive before reopening it.' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists events_archived_stays_locked on public.events;
create trigger events_archived_stays_locked before update of status on public.events
  for each row execute function public.archived_stays_locked();

-- Public addresses of deleted events lead nowhere (the address stays held until purged).
create or replace function public.event_by_slug(p_slug text)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.id from public.events e where e.public_slug = lower(trim(p_slug)) and e.deleted_at is null;
$$;

-- Deleted practices drop out of the team site's season stats (archived ones still count).
do $$
declare
  d text;
  n text;
begin
  d := pg_get_functiondef('public.members_practice_data()'::regprocedure);
  n := replace(d, 'where e.kind = ''practice''', 'where e.kind = ''practice'' and e.deleted_at is null');
  if n = d and position('e.deleted_at is null' in d) = 0 then
    raise exception 'members_practice_data: practice filter not found';
  end if;
  execute n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Asking the build-standings function to remove an event's storage files
-- ---------------------------------------------------------------------------
create or replace function public.request_event_file_cleanup(p_event uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare
  v_url text;
  v_secret text;
begin
  select value into v_url from private.settings where key = 'standings_function_url';
  select value into v_secret from private.settings where key = 'standings_function_secret';
  if v_url is null or to_regproc('net.http_post') is null then
    return; -- local/dev without pg_net
  end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url,
          jsonb_build_object('event_id', p_event, 'purge', true),
          jsonb_build_object('Content-Type', 'application/json', 'x-standings-secret', coalesce(v_secret, ''));
end;
$$;

-- ---------------------------------------------------------------------------
-- Actions
-- ---------------------------------------------------------------------------
create or replace function public.require_event_editor(p_event uuid)
returns public.events language plpgsql stable security definer set search_path = public as $$
declare
  v public.events;
begin
  select * into v from public.events e where e.id = p_event;
  if v.id is null or not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can do that.' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- Archives and locks. Already archived: no change.
create or replace function public.archive_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.events := public.require_event_editor(p_event);
begin
  if v.deleted_at is not null then
    raise exception 'This event is in Trash. Restore it first.' using errcode = '22023';
  end if;
  update public.events set status = 'locked', archived_at = coalesce(archived_at, now()) where id = p_event;
end;
$$;

-- Back on the list, still locked.
create or replace function public.unarchive_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_event_editor(p_event);
  update public.events set archived_at = null where id = p_event;
end;
$$;

-- Moves to Trash; the public board files are removed (the build function sees deleted_at).
create or replace function public.trash_event(p_event uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare
  v public.events := public.require_event_editor(p_event);
  v_at timestamptz := coalesce(v.deleted_at, now());
begin
  update public.events set deleted_at = v_at where id = p_event;
  perform public.request_standings_build(p_event);
  return v_at + interval '30 days';
end;
$$;

-- Out of Trash; the board is rebuilt. An archived event stays archived.
create or replace function public.restore_event(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_event_editor(p_event);
  update public.events set deleted_at = null where id = p_event;
  perform public.request_standings_build(p_event);
end;
$$;

-- Removes rows for good and asks for the storage files to be removed. Internal.
create or replace function public.purge_event_now(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.events where id = p_event;
  perform public.request_event_file_cleanup(p_event);
end;
$$;

-- "Delete forever now" from Trash: the event's name must be typed to confirm.
create or replace function public.purge_event(p_event uuid, p_confirm_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.events := public.require_event_editor(p_event);
begin
  if v.deleted_at is null then
    raise exception 'Move it to Trash first.' using errcode = '22023';
  end if;
  if lower(regexp_replace(trim(coalesce(p_confirm_name, '')), '\s+', ' ', 'g'))
     <> lower(regexp_replace(trim(v.name), '\s+', ' ', 'g')) then
    raise exception 'Type the name exactly as shown to confirm.' using errcode = '22023';
  end if;
  perform public.purge_event_now(p_event);
end;
$$;

-- Nightly: remove everything that has been in Trash for 30 days.
create or replace function public.purge_expired_events()
returns int language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in select id from public.events where deleted_at < now() - interval '30 days' loop
    perform public.purge_event_now(r.id);
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke all on function public.refuse_closed_event(), public.archived_stays_locked(), public.request_event_file_cleanup(uuid), public.require_event_editor(uuid),
  public.purge_event_now(uuid), public.purge_expired_events() from public, anon, authenticated;
revoke all on function public.archive_event(uuid), public.unarchive_event(uuid), public.trash_event(uuid),
  public.restore_event(uuid), public.purge_event(uuid, text) from public, anon;
grant execute on function public.archive_event(uuid), public.unarchive_event(uuid), public.trash_event(uuid),
  public.restore_event(uuid), public.purge_event(uuid, text) to authenticated;

-- Nightly at 3:17 am Central (09:17 UTC), where pg_cron is available.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-trashed-events';
    perform cron.schedule('purge-trashed-events', '17 9 * * *', 'select public.purge_expired_events()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%); run select public.purge_expired_events() on a schedule instead', sqlerrm;
end;
$$;
