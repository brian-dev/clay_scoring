-- Managing shooters and squads after the import (decided by Brian, Dec 17, 2026).
--
-- * Shooters: add, edit (name, under-18, division, team, registration ID, email, phone),
--   delete (only with no scores) or Withdraw. A withdrawn shooter stays on the leaderboard as
--   "WD" (no rank, no awards, no team or Lewis score) and can't be scored any more.
-- * Check-in on event day.
-- * Squads: add, renumber, delete (only if nothing in it has been scored), reorder, and place
--   shooters. A shooter can't move to another squad (or out of one) once any score has been
--   recorded for them.
-- * Squad size per event (default 4); a warning, not a block.
-- * Auto-squad: the app plans the placements; apply_squad_plan saves them with the same rules.
-- * Reprint reminders: squads.changed_at moves when a squad's card would print differently;
--   events.cards_printed_at is set when the organizer prints squad cards.
-- * Re-import adds only shooters it doesn't already have (same registration ID, or with no ID
--   the same first and last name); everything that already exists is skipped.

alter table public.events
  add column if not exists squad_size int not null default 4 check (squad_size between 1 and 12),
  add column if not exists cards_printed_at timestamptz;
grant select (squad_size, cards_printed_at) on public.events to authenticated;
grant update (squad_size) on public.events to authenticated;

alter table public.shooters
  add column if not exists withdrawn_at timestamptz,
  add column if not exists checked_in_at timestamptz;

alter table public.squads add column if not exists changed_at timestamptz;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.shooter_has_scores(p_shooter uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.score_events s where s.shooter_id = p_shooter);
$$;

create or replace function public.require_shooter_admin(p_shooter uuid)
returns public.shooters language plpgsql stable security definer set search_path = public as $$
declare
  v public.shooters;
begin
  select * into v from public.shooters s where s.id = p_shooter;
  if v.id is null or not public.is_admin(v.event_id) then
    raise exception 'Only the people who run this event can change its shooters.' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function public.require_squad_admin(p_squad uuid)
returns public.squads language plpgsql stable security definer set search_path = public as $$
declare
  v public.squads;
begin
  select * into v from public.squads q where q.id = p_squad;
  if v.id is null or not public.is_admin(v.event_id) then
    raise exception 'Only the people who run this event can change its squads.' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function public.shooter_label(v public.shooters)
returns text language sql immutable as $$
  select trim(v.first_name || ' ' || v.last_name);
$$;

-- Rewrites a squad's shooting order to 1..n in the given order (two steps, because the order is
-- unique: first lift every position out of the way, then write the final ones).
create or replace function public.write_squad_order(p_squad uuid, p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.squad_members set shoot_order = shoot_order + 100000 where squad_id = p_squad;
  update public.squad_members m set shoot_order = x.ord
  from unnest(p_ids) with ordinality as x(id, ord)
  where m.squad_id = p_squad and m.shooter_id = x.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reprint reminders: when a squad's card would print differently
-- ---------------------------------------------------------------------------
create or replace function public.touch_squad_members()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.squads set changed_at = clock_timestamp()
  where id in (
    (case when tg_op in ('INSERT', 'UPDATE') then new.squad_id end),
    (case when tg_op in ('UPDATE', 'DELETE') then old.squad_id end)
  );
  return null;
end;
$$;
drop trigger if exists squad_members_touch on public.squad_members;
create trigger squad_members_touch after insert or update or delete on public.squad_members
  for each row execute function public.touch_squad_members();

create or replace function public.touch_shooter_squad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.first_name, new.last_name, new.is_minor, new.division_id, new.team_id, new.withdrawn_at)
     is distinct from (old.first_name, old.last_name, old.is_minor, old.division_id, old.team_id, old.withdrawn_at) then
    update public.squads set changed_at = clock_timestamp()
    where id = (select m.squad_id from public.squad_members m where m.shooter_id = new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists shooters_touch_squad on public.shooters;
create trigger shooters_touch_squad after update on public.shooters
  for each row execute function public.touch_shooter_squad();

create or replace function public.touch_squad_number()
returns trigger language plpgsql as $$
begin
  if new.number is distinct from old.number then
    new.changed_at := clock_timestamp();
  end if;
  return new;
end;
$$;
drop trigger if exists squads_touch_number on public.squads;
create trigger squads_touch_number before update of number on public.squads
  for each row execute function public.touch_squad_number();

-- Withdrawn shooters can't be scored.
create or replace function public.refuse_withdrawn_shooter()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.shooters s where s.id = new.shooter_id and s.withdrawn_at is not null) then
    raise exception 'This shooter has withdrawn, so they can''t be scored.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists score_events_refuse_withdrawn on public.score_events;
create trigger score_events_refuse_withdrawn before insert on public.score_events
  for each row execute function public.refuse_withdrawn_shooter();

-- ---------------------------------------------------------------------------
-- Scorers don't see withdrawn shooters
-- ---------------------------------------------------------------------------
create or replace function public.squad_by_token(p_squad_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_squad public.squads;
begin
  select * into v_squad from public.squads q where q.qr_token = p_squad_token;
  if v_squad.id is null or not public.is_staff(v_squad.event_id) then
    raise exception 'Unknown squad card.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'id', v_squad.id, 'number', v_squad.number, 'is_practice', v_squad.is_practice,
    'turn_order', (select e.turn_order from public.events e where e.id = v_squad.event_id),
    'score_round', (select e.score_round from public.events e where e.id = v_squad.event_id),
    'shooters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sh.id, 'first_name', sh.first_name, 'last_name', sh.last_name,
        'is_minor', sh.is_minor, 'shoot_order', m.shoot_order) order by m.shoot_order)
      from public.squad_members m join public.shooters sh on sh.id = m.shooter_id
      where m.squad_id = v_squad.id and sh.withdrawn_at is null), '[]'::jsonb)
  );
end;
$$;

create or replace function public.confirm_station(p_squad_id uuid, p_station_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_station public.stations;
  v_missing int;
  v_practice boolean;
begin
  select * into v_station from public.stations s where s.id = p_station_id;
  if v_station.id is null or not public.is_staff(v_station.event_id) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select q.is_practice or e.kind = 'practice' into v_practice
  from public.squads q join public.events e on e.id = q.event_id
  where q.id = p_squad_id and q.event_id = v_station.event_id;
  if v_practice is null then
    raise exception 'Unknown squad.' using errcode = '22023';
  end if;
  if v_practice then
    return jsonb_build_object('status', 'practice');
  end if;

  select count(*) into v_missing
  from public.squad_members m
  join public.shooters sh on sh.id = m.shooter_id and sh.withdrawn_at is null
  cross join generate_series(1, v_station.target_count) as t(n)
  where m.squad_id = p_squad_id
    and not exists (
      select 1 from public.effective_scores es
      where es.shooter_id = m.shooter_id and es.station_id = p_station_id and es.target_no = t.n
    );
  if v_missing > 0 then
    raise exception '% target(s) still need a score before confirming.', v_missing using errcode = '22023';
  end if;

  insert into public.station_confirmations (squad_id, station_id, event_id, status, confirmed_by)
  values (p_squad_id, p_station_id, v_station.event_id, 'confirmed', public.my_staff_id(v_station.event_id))
  on conflict (squad_id, station_id) do nothing;

  perform public.request_standings_build(v_station.event_id);
  return jsonb_build_object('status', 'confirmed');
end;
$$;

-- ---------------------------------------------------------------------------
-- Shooters
-- ---------------------------------------------------------------------------

-- What has scores: shooters that can't move squads, squads that can't be deleted.
create or replace function public.roster_score_flags(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can see this.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'shooters', coalesce((select jsonb_agg(distinct s.shooter_id) from public.score_events s where s.event_id = p_event), '[]'::jsonb),
    'squads', coalesce((select jsonb_agg(distinct s.squad_id) from public.score_events s where s.event_id = p_event), '[]'::jsonb)
  );
end;
$$;

-- Adds (p_shooter null) or edits a shooter. p: first_name, last_name, is_minor, division_id,
-- team (a name; created if new; empty = none), registration_ref, email, phone.
create or replace function public.save_shooter(p_event uuid, p_shooter uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_shooter;
  v_first text := trim(coalesce(p ->> 'first_name', ''));
  v_div uuid := nullif(p ->> 'division_id', '')::uuid;
  v_team_name text := trim(coalesce(p ->> 'team', ''));
  v_team uuid;
  v_email text := nullif(trim(coalesce(p ->> 'email', '')), '');
  v_phone text := nullif(trim(coalesce(p ->> 'phone', '')), '');
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can change its shooters.' using errcode = '42501';
  end if;
  if v_first = '' then
    raise exception 'First name is missing.' using errcode = '22023';
  end if;
  if v_div is not null and not exists (select 1 from public.divisions d where d.id = v_div and d.event_id = p_event) then
    raise exception 'That division isn''t part of this event.' using errcode = '22023';
  end if;
  if v_team_name <> '' then
    insert into public.teams (event_id, name) values (p_event, v_team_name) on conflict (event_id, name) do nothing;
    select t.id into v_team from public.teams t where t.event_id = p_event and t.name = v_team_name;
  end if;

  if v_id is null then
    insert into public.shooters (event_id, first_name, last_name, is_minor, division_id, team_id, registration_ref)
    values (p_event, v_first, trim(coalesce(p ->> 'last_name', '')), coalesce((p ->> 'is_minor')::boolean, false),
            v_div, v_team, nullif(trim(coalesce(p ->> 'registration_ref', '')), ''))
    returning id into v_id;
  else
    update public.shooters set
      first_name = v_first,
      last_name = trim(coalesce(p ->> 'last_name', '')),
      is_minor = coalesce((p ->> 'is_minor')::boolean, false),
      division_id = v_div,
      team_id = v_team,
      registration_ref = nullif(trim(coalesce(p ->> 'registration_ref', '')), '')
    where id = v_id and event_id = p_event;
    if not found then
      raise exception 'That shooter isn''t part of this event.' using errcode = '22023';
    end if;
  end if;

  if v_email is null and v_phone is null then
    delete from public.shooter_contacts where shooter_id = v_id;
  else
    insert into public.shooter_contacts (shooter_id, event_id, email, phone) values (v_id, p_event, v_email, v_phone)
    on conflict (shooter_id) do update set email = excluded.email, phone = excluded.phone;
  end if;

  perform public.request_standings_build(p_event);
  return v_id;
end;
$$;

create or replace function public.shooter_contact(p_shooter uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_shooter_admin(p_shooter);
  return coalesce((select jsonb_build_object('email', c.email, 'phone', c.phone) from public.shooter_contacts c where c.shooter_id = p_shooter),
                  jsonb_build_object('email', null, 'phone', null));
end;
$$;

-- Puts a shooter in a squad at a position (1 = first; null = last), moves them within their
-- squad, or (p_squad null) takes them out of their squad. Shooters with scores stay in their squad.
create or replace function public.place_shooter(p_shooter uuid, p_squad uuid, p_position int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.shooters := public.require_shooter_admin(p_shooter);
  v_old uuid;
  v_squad public.squads;
  v_ids uuid[];
  v_pos int;
begin
  select m.squad_id into v_old from public.squad_members m where m.shooter_id = p_shooter;
  if p_squad is not null then
    select * into v_squad from public.squads q where q.id = p_squad;
    if v_squad.id is null or v_squad.event_id <> v.event_id then
      raise exception 'That squad isn''t part of this event.' using errcode = '22023';
    end if;
    if v_squad.is_practice then
      raise exception 'The practice squad is only for phone checks.' using errcode = '22023';
    end if;
  end if;
  if v_old is distinct from p_squad and v_old is not null and public.shooter_has_scores(p_shooter) then
    raise exception '% already has scores in squad %, so they can''t move to another squad.',
      public.shooter_label(v), (select number from public.squads where id = v_old) using errcode = '22023';
  end if;

  if v_old is not null then
    delete from public.squad_members where shooter_id = p_shooter;
    if v_old is distinct from p_squad then
      perform public.write_squad_order(v_old, (select array_agg(m.shooter_id order by m.shoot_order) from public.squad_members m where m.squad_id = v_old));
    end if;
  end if;

  if p_squad is not null then
    select coalesce(array_agg(m.shooter_id order by m.shoot_order), '{}') into v_ids from public.squad_members m where m.squad_id = p_squad;
    v_pos := least(greatest(coalesce(p_position, cardinality(v_ids) + 1), 1), cardinality(v_ids) + 1);
    insert into public.squad_members (squad_id, shooter_id, shoot_order) values (p_squad, p_shooter, 90000);
    perform public.write_squad_order(p_squad, v_ids[1:v_pos - 1] || p_shooter || v_ids[v_pos:]);
  end if;

  perform public.request_standings_build(v.event_id);
end;
$$;

-- Saves a squad's shooting order (every member, in order).
create or replace function public.set_squad_order(p_squad uuid, p_shooters uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.squads := public.require_squad_admin(p_squad);
begin
  if (select coalesce(array_agg(m.shooter_id order by m.shooter_id), '{}') from public.squad_members m where m.squad_id = p_squad)
     is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(p_shooters) x) then
    raise exception 'The squad changed while you were editing. Reload and try again.' using errcode = '22023';
  end if;
  perform public.write_squad_order(p_squad, p_shooters);
  perform public.request_standings_build(v.event_id);
end;
$$;

-- Withdraw (or reinstate). A withdrawn shooter keeps their scores but gets no rank or award.
create or replace function public.set_shooter_withdrawn(p_shooter uuid, p_withdrawn boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.shooters := public.require_shooter_admin(p_shooter);
begin
  update public.shooters set withdrawn_at = case when p_withdrawn then coalesce(withdrawn_at, now()) end where id = p_shooter;
  perform public.request_standings_build(v.event_id);
end;
$$;

-- Deletes a shooter who has no scores (anyone with scores can only be withdrawn).
create or replace function public.delete_shooter(p_shooter uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.shooters := public.require_shooter_admin(p_shooter);
  v_squad uuid;
begin
  if public.shooter_has_scores(p_shooter) then
    raise exception '% already has scores. Withdraw them instead.', public.shooter_label(v) using errcode = '22023';
  end if;
  select m.squad_id into v_squad from public.squad_members m where m.shooter_id = p_shooter;
  delete from public.shooters where id = p_shooter;
  if v_squad is not null then
    perform public.write_squad_order(v_squad, (select array_agg(m.shooter_id order by m.shoot_order) from public.squad_members m where m.squad_id = v_squad));
  end if;
  perform public.request_standings_build(v.event_id);
end;
$$;

create or replace function public.set_checked_in(p_shooter uuid, p_in boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_shooter_admin(p_shooter);
  update public.shooters set checked_in_at = case when p_in then coalesce(checked_in_at, now()) end where id = p_shooter;
end;
$$;

-- ---------------------------------------------------------------------------
-- Squads
-- ---------------------------------------------------------------------------

-- Adds an empty squad (p_number null = the next number). Returns its number.
create or replace function public.add_squad(p_event uuid, p_number int)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_n int := p_number;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can change its squads.' using errcode = '42501';
  end if;
  if v_n is null then
    select coalesce(max(number), 0) + 1 into v_n from public.squads where event_id = p_event and not is_practice;
    while exists (select 1 from public.squads where event_id = p_event and number = v_n) loop
      v_n := v_n + 1;
    end loop;
  elsif v_n < 1 or v_n > 9999 then
    raise exception 'Squad numbers go from 1 to 9999.' using errcode = '22023';
  elsif exists (select 1 from public.squads where event_id = p_event and number = v_n) then
    raise exception 'There''s already a squad %.', v_n using errcode = '22023';
  end if;
  insert into public.squads (event_id, number, changed_at) values (p_event, v_n, clock_timestamp());
  return v_n;
end;
$$;

create or replace function public.renumber_squad(p_squad uuid, p_number int)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.squads := public.require_squad_admin(p_squad);
begin
  if v.is_practice then
    raise exception 'The practice squad keeps its number.' using errcode = '22023';
  end if;
  if p_number is null or p_number < 1 or p_number > 9999 then
    raise exception 'Squad numbers go from 1 to 9999.' using errcode = '22023';
  end if;
  if exists (select 1 from public.squads where event_id = v.event_id and number = p_number and id <> p_squad) then
    raise exception 'There''s already a squad %.', p_number using errcode = '22023';
  end if;
  update public.squads set number = p_number where id = p_squad;
  perform public.request_standings_build(v.event_id);
end;
$$;

-- Deletes a squad nobody in it has been scored in; its shooters become unsquadded.
create or replace function public.delete_squad(p_squad uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  v public.squads := public.require_squad_admin(p_squad);
  v_n int;
begin
  if v.is_practice then
    raise exception 'Use "Remove the practice squad" for the practice squad.' using errcode = '22023';
  end if;
  if exists (select 1 from public.score_events s where s.squad_id = p_squad)
     or exists (select 1 from public.station_confirmations c where c.squad_id = p_squad) then
    raise exception 'Squad % already has scores, so it can''t be deleted.', v.number using errcode = '22023';
  end if;
  select count(*) into v_n from public.squad_members where squad_id = p_squad;
  delete from public.squads where id = p_squad;
  perform public.request_standings_build(v.event_id);
  return v_n;
end;
$$;

-- Saves an auto-squad plan: [{shooter_id, squad_number}], each added at the end of its squad
-- (squads are created as needed). Shooters already in a squad are refused.
create or replace function public.apply_squad_plan(p_event uuid, p_plan jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_squad public.squads;
  v_shooter public.shooters;
  v_placed int := 0;
  v_before int;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can change its squads.' using errcode = '42501';
  end if;
  select count(*) into v_before from public.squads where event_id = p_event;
  for r in select * from jsonb_array_elements(p_plan) loop
    select * into v_shooter from public.shooters s where s.id = (r ->> 'shooter_id')::uuid and s.event_id = p_event;
    if v_shooter.id is null then
      raise exception 'A shooter in the plan isn''t part of this event. Reload and try again.' using errcode = '22023';
    end if;
    if exists (select 1 from public.squad_members m where m.shooter_id = v_shooter.id) then
      raise exception '% is already in a squad. Reload and try again.', public.shooter_label(v_shooter) using errcode = '22023';
    end if;
    insert into public.squads (event_id, number) values (p_event, (r ->> 'squad_number')::int)
    on conflict (event_id, number) do nothing;
    select * into v_squad from public.squads q where q.event_id = p_event and q.number = (r ->> 'squad_number')::int;
    if v_squad.is_practice then
      raise exception 'Squad % is the practice squad.', v_squad.number using errcode = '22023';
    end if;
    insert into public.squad_members (squad_id, shooter_id, shoot_order)
    select v_squad.id, v_shooter.id, coalesce(max(m.shoot_order), 0) + 1 from public.squad_members m where m.squad_id = v_squad.id;
    v_placed := v_placed + 1;
  end loop;
  perform public.request_standings_build(p_event);
  return jsonb_build_object('placed', v_placed, 'squads_created', (select count(*) from public.squads where event_id = p_event) - v_before);
end;
$$;

create or replace function public.mark_cards_printed(p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can do that.' using errcode = '42501';
  end if;
  update public.events set cards_printed_at = clock_timestamp() where id = p_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- Import: add only what's new; skip shooters already registered
-- ---------------------------------------------------------------------------
create or replace function public.import_registrations(p_event uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  i int := 0;
  errors jsonb := '[]'::jsonb;
  v_div uuid;
  v_team uuid;
  v_squad uuid;
  v_shooter uuid;
  v_order int;
  v_shooters int := 0;
  v_skipped int := 0;
  v_teams_before int;
  v_squads_before int;
  v_ref text;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only an event admin can import registrations.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Nothing to import.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'Import at most 2,000 shooters at a time.' using errcode = '22023';
  end if;

  -- Pass 1: validate everything before saving anything.
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    if length(trim(coalesce(r ->> 'first_name', ''))) = 0 then
      errors := errors || jsonb_build_object('row', i, 'message', 'First name is missing.');
    end if;
    if coalesce(r ->> 'division', '') <> '' and not exists (
      select 1 from public.divisions d where d.event_id = p_event and lower(d.name) = lower(trim(r ->> 'division'))
    ) then
      errors := errors || jsonb_build_object('row', i, 'message', format('Unknown division "%s".', r ->> 'division'));
    end if;
    if coalesce(r ->> 'squad', '') <> '' and (r ->> 'squad') !~ '^[0-9]{1,4}$' then
      errors := errors || jsonb_build_object('row', i, 'message', format('Squad "%s" must be a number.', r ->> 'squad'));
    end if;
    if (case when coalesce(r ->> 'squad', '') ~ '^[0-9]{1,4}$' then exists (
      select 1 from public.squads q where q.event_id = p_event and q.number = (r ->> 'squad')::int and q.is_practice
    ) else false end) then
      errors := errors || jsonb_build_object('row', i, 'message', format('Squad %s is the practice squad.', r ->> 'squad'));
    end if;
    if coalesce(r ->> 'shoot_order', '') <> '' and (r ->> 'shoot_order') !~ '^[1-9][0-9]?$' then
      errors := errors || jsonb_build_object('row', i, 'message', 'Shooting order must be a number from 1 to 99.');
    end if;
  end loop;

  -- Duplicate shooting positions inside the file.
  errors := errors || coalesce((
    select jsonb_agg(jsonb_build_object('row', x.ord, 'message', format('Squad %s already has a shooter in position %s.', x.squad, x.pos)))
    from (
      select e.ord, e.v ->> 'squad' as squad, e.v ->> 'shoot_order' as pos,
             row_number() over (partition by e.v ->> 'squad', e.v ->> 'shoot_order' order by e.ord) as n
      from jsonb_array_elements(p_rows) with ordinality as e(v, ord)
      where coalesce(e.v ->> 'squad', '') <> '' and coalesce(e.v ->> 'shoot_order', '') <> ''
    ) x where x.n > 1), '[]'::jsonb);

  if jsonb_array_length(errors) > 0 then
    return jsonb_build_object('ok', false, 'errors', errors);
  end if;

  select count(*) into v_teams_before from public.teams where event_id = p_event;
  select count(*) into v_squads_before from public.squads where event_id = p_event;

  -- Pass 2: save what's new.
  for r in select * from jsonb_array_elements(p_rows) loop
    v_div := null; v_team := null; v_squad := null;
    v_ref := nullif(trim(coalesce(r ->> 'registration_ref', '')), '');

    -- Already registered (same registration ID; with no ID, the same name): skip it entirely.
    if exists (
      select 1 from public.shooters s
      where s.event_id = p_event
        and (case when v_ref is not null then s.registration_ref = v_ref
                  else lower(regexp_replace(trim(s.first_name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(r ->> 'first_name'), '\s+', ' ', 'g'))
                   and lower(regexp_replace(trim(s.last_name), '\s+', ' ', 'g')) = lower(regexp_replace(trim(coalesce(r ->> 'last_name', '')), '\s+', ' ', 'g'))
             end)
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if coalesce(r ->> 'division', '') <> '' then
      select d.id into v_div from public.divisions d where d.event_id = p_event and lower(d.name) = lower(trim(r ->> 'division'));
    end if;

    if length(trim(coalesce(r ->> 'team', ''))) > 0 then
      insert into public.teams (event_id, name) values (p_event, trim(r ->> 'team'))
      on conflict (event_id, name) do nothing;
      select t.id into v_team from public.teams t where t.event_id = p_event and t.name = trim(r ->> 'team');
    end if;

    insert into public.shooters (event_id, first_name, last_name, is_minor, division_id, team_id, registration_ref)
    values (p_event, trim(r ->> 'first_name'), trim(coalesce(r ->> 'last_name', '')),
            coalesce((r ->> 'is_minor')::boolean, false), v_div, v_team, v_ref)
    returning id into v_shooter;

    if coalesce(r ->> 'email', '') <> '' or coalesce(r ->> 'phone', '') <> '' then
      insert into public.shooter_contacts (shooter_id, event_id, email, phone)
      values (v_shooter, p_event, nullif(trim(coalesce(r ->> 'email', '')), ''), nullif(trim(coalesce(r ->> 'phone', '')), ''));
    end if;

    if coalesce(r ->> 'squad', '') <> '' then
      insert into public.squads (event_id, number) values (p_event, (r ->> 'squad')::int)
      on conflict (event_id, number) do nothing;
      select q.id into v_squad from public.squads q where q.event_id = p_event and q.number = (r ->> 'squad')::int;

      if coalesce(r ->> 'shoot_order', '') <> ''
         and not exists (select 1 from public.squad_members m where m.squad_id = v_squad and m.shoot_order = (r ->> 'shoot_order')::int) then
        v_order := (r ->> 'shoot_order')::int;
      else
        select coalesce(max(m.shoot_order), 0) + 1 into v_order from public.squad_members m where m.squad_id = v_squad;
      end if;
      insert into public.squad_members (squad_id, shooter_id, shoot_order) values (v_squad, v_shooter, v_order);
    end if;

    v_shooters := v_shooters + 1;
  end loop;

  if v_shooters > 0 then
    perform public.request_standings_build(p_event);
  end if;
  return jsonb_build_object(
    'ok', true,
    'shooters', v_shooters,
    'skipped', v_skipped,
    'teams_created', (select count(*) from public.teams where event_id = p_event) - v_teams_before,
    'squads_created', (select count(*) from public.squads where event_id = p_event) - v_squads_before
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
revoke all on function public.shooter_has_scores(uuid), public.require_shooter_admin(uuid), public.require_squad_admin(uuid),
  public.shooter_label(public.shooters), public.write_squad_order(uuid, uuid[]), public.touch_squad_members(),
  public.touch_shooter_squad(), public.touch_squad_number(), public.refuse_withdrawn_shooter()
  from public, anon, authenticated;
revoke all on function public.roster_score_flags(uuid), public.save_shooter(uuid, uuid, jsonb), public.shooter_contact(uuid),
  public.place_shooter(uuid, uuid, int), public.set_squad_order(uuid, uuid[]), public.set_shooter_withdrawn(uuid, boolean),
  public.delete_shooter(uuid), public.set_checked_in(uuid, boolean), public.add_squad(uuid, int), public.renumber_squad(uuid, int),
  public.delete_squad(uuid), public.apply_squad_plan(uuid, jsonb), public.mark_cards_printed(uuid)
  from public, anon;
grant execute on function public.roster_score_flags(uuid), public.save_shooter(uuid, uuid, jsonb), public.shooter_contact(uuid),
  public.place_shooter(uuid, uuid, int), public.set_squad_order(uuid, uuid[]), public.set_shooter_withdrawn(uuid, boolean),
  public.delete_shooter(uuid), public.set_checked_in(uuid, boolean), public.add_squad(uuid, int), public.renumber_squad(uuid, int),
  public.delete_squad(uuid), public.apply_squad_plan(uuid, jsonb), public.mark_cards_printed(uuid)
  to authenticated;
