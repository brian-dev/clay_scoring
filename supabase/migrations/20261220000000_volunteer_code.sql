-- Volunteer sign-in by QR code (decided by Brian, Dec 18, 2026).
--
-- * events.volunteer_code: a long random code printed as a QR on the volunteer sign-in sheet.
--   Scanning it replaces typing the event code and scorer PIN; the volunteer only gives a name.
-- * It signs people in as scorers only. Referees still use their PIN.
-- * Only the event's organizers can read it (like the PIN hashes, it is never granted to clients)
--   or replace it. Replacing it stops the old sheet; people already signed in stay signed in.
-- * The event code and PIN keep working.

alter table public.events add column volunteer_code text not null default public.new_token(18);
create unique index events_volunteer_code_key on public.events (volunteer_code);

-- The code for an event's sign-in sheet.
create function public.volunteer_code(p_event uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin(p_event) then
    raise exception 'Only an event organizer can see the volunteer sign-in code.' using errcode = '42501';
  end if;
  return (select e.volunteer_code from public.events e where e.id = p_event and e.kind = 'event');
end;
$$;

create function public.replace_volunteer_code(p_event uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only an event organizer can replace the volunteer sign-in code.' using errcode = '42501';
  end if;
  update public.events e set volunteer_code = public.new_token(18)
   where e.id = p_event and e.kind = 'event' returning e.volunteer_code into v_code;
  return v_code;
end;
$$;

-- Which event a scanned code is for, so the phone can name it before anyone signs in.
-- Nothing comes back for a replaced code or an event in Trash.
create function public.event_by_volunteer_code(p_code text)
returns table (event_id uuid, event_name text) language sql stable security definer set search_path = '' as $$
  select e.id, e.name from public.events e
   where e.volunteer_code = trim(p_code) and e.kind = 'event' and e.deleted_at is null;
$$;

-- Same result as join_event with the scorer PIN.
create function public.join_event_by_code(p_code text, p_display_name text)
returns table (event_id uuid, staff_id uuid, role public.staff_role, event_name text)
language plpgsql security definer set search_path = public as $$
declare
  v_event public.events;
  v_staff uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_display_name, ''))) = 0 then
    raise exception 'Please enter your name.' using errcode = '22023';
  end if;
  select * into v_event from public.events e where e.volunteer_code = trim(p_code) and e.kind = 'event';
  if v_event.id is null then
    raise exception 'This sign-in code no longer works. Ask the organizer for the current one.' using errcode = '28000';
  end if;

  insert into public.staff as s (event_id, user_id, role, display_name)
  values (v_event.id, auth.uid(), 'scorer', trim(p_display_name))
  on conflict on constraint staff_event_id_user_id_role_key
    do update set display_name = excluded.display_name
  returning s.id into v_staff;

  return query select v_event.id, v_staff, 'scorer'::public.staff_role, v_event.name;
end;
$$;

revoke all on function public.volunteer_code(uuid), public.replace_volunteer_code(uuid),
  public.event_by_volunteer_code(text), public.join_event_by_code(text, text) from public, anon, authenticated;
grant execute on function public.volunteer_code(uuid), public.replace_volunteer_code(uuid),
  public.join_event_by_code(text, text) to authenticated;
grant execute on function public.event_by_volunteer_code(text) to anon, authenticated;
