-- How teams work, per event (decided by Brian, Dec 17, 2026):
--   'squads'   each squad is a team (sponsor/fundraiser shoots). Default for new events.
--   'separate' teams and squads are separate (club/school shoots). Existing events keep this.
--   'none'     no team scoring.
--
-- In 'squads' mode every real squad has a team (squads.team_id) and its shooters' team always
-- follows their squad (triggers). Registration puts everyone with the same Team name in one
-- squad; a squad with no team name gets a generated, family-friendly, clay-themed name
-- ("Orange Crush"), never "Squad 3". Boards show "Orange Crush · Squad 3". A team bigger than
-- the squad size still imports (one squad) and is flagged for correction. The mode can change
-- until anyone in the event has a score.

alter table public.events add column if not exists team_mode text not null default 'separate'
  check (team_mode in ('squads', 'separate', 'none'));
alter table public.events alter column team_mode set default 'squads';
grant select (team_mode) on public.events to authenticated;

-- Practices never use team scoring.
create or replace function public.practice_no_teams()
returns trigger language plpgsql as $$
begin
  if new.kind = 'practice' then
    new.team_mode := 'none';
  end if;
  return new;
end;
$$;
drop trigger if exists events_practice_no_teams on public.events;
create trigger events_practice_no_teams before insert on public.events
  for each row execute function public.practice_no_teams();
update public.events set team_mode = 'none' where kind = 'practice';

alter table public.squads add column if not exists team_id uuid references public.teams on delete set null;
create unique index if not exists squads_team_once on public.squads (team_id) where team_id is not null;

-- ---------------------------------------------------------------------------
-- Generated team names (keep in step with apps/web/src/admin/teamNames.ts; a unit test checks)
-- ---------------------------------------------------------------------------
create or replace function public.squad_team_names()
returns text[] language sql immutable as $$
  select array[
    'The Clay Crushers', 'Orange Crush', 'Pull Request', 'Dust Makers', 'The Chip Shots', 'Bird Watchers',
    'Lucky Breaks', 'Break Dancers', 'The Fast Breaks', 'Trap Stars', 'Skeet Streak', 'Sporting Chance',
    'The Over-Unders', 'Side-by-Siders', 'Eagle Eyes', 'Moving Targets', 'Sky Sweepers', 'Orange Peelers',
    'Teal Appeal', 'The Rabbit Chasers', 'High House Heroes', 'Low House Legends', 'The Report Pairs', 'Clay Daze',
    'Smoke & Dust', 'Station Hoppers', 'Pattern Seekers', 'Fifty Straight Hopefuls', 'Clay Pigeon Club', 'The Pull Crew'
  ]::text[];
$$;

-- The first listed name no team in the event uses yet; "Squad N" once the list runs out.
create or replace function public.next_squad_team_name(p_event uuid, p_number int)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select n from unnest(public.squad_team_names()) with ordinality as x(n, ord)
     where not exists (select 1 from public.teams t where t.event_id = p_event and lower(t.name) = lower(x.n))
     order by x.ord limit 1),
    'Squad ' || p_number);
$$;

-- Gives a squad a team: an existing team by name, or a new generated name. Returns the team id.
create or replace function public.ensure_squad_team(p_squad uuid, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v public.squads;
  v_name text := nullif(trim(coalesce(p_name, '')), '');
  v_team uuid;
begin
  select * into v from public.squads where id = p_squad;
  if v.team_id is not null and v_name is null then
    return v.team_id;
  end if;
  v_name := coalesce(v_name, public.next_squad_team_name(v.event_id, v.number));
  insert into public.teams (event_id, name) values (v.event_id, v_name) on conflict (event_id, name) do nothing;
  select t.id into v_team from public.teams t where t.event_id = v.event_id and t.name = v_name;
  update public.squads set team_id = v_team where id = p_squad;
  return v_team;
end;
$$;

-- ---------------------------------------------------------------------------
-- In 'squads' mode a shooter's team follows their squad
-- ---------------------------------------------------------------------------
create or replace function public.squad_team_follow_members()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_mode text;
  v_team uuid;
begin
  if tg_op in ('INSERT', 'UPDATE') then
    select e.team_mode, q.team_id into v_mode, v_team
    from public.squads q join public.events e on e.id = q.event_id where q.id = new.squad_id and not q.is_practice;
    if v_mode = 'squads' then
      update public.shooters set team_id = v_team where id = new.shooter_id and team_id is distinct from v_team;
    end if;
  elsif tg_op = 'DELETE' then
    select e.team_mode into v_mode from public.squads q join public.events e on e.id = q.event_id where q.id = old.squad_id;
    if v_mode = 'squads' and not exists (select 1 from public.squad_members m where m.shooter_id = old.shooter_id) then
      update public.shooters set team_id = null where id = old.shooter_id;
    end if;
  end if;
  return null;
end;
$$;
drop trigger if exists squad_members_team on public.squad_members;
create trigger squad_members_team after insert or update or delete on public.squad_members
  for each row execute function public.squad_team_follow_members();

create or replace function public.squad_team_follow_squad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.team_id is distinct from old.team_id
     and (select team_mode from public.events where id = new.event_id) = 'squads' then
    update public.shooters s set team_id = new.team_id
    from public.squad_members m where m.squad_id = new.id and s.id = m.shooter_id;
  end if;
  return null;
end;
$$;
drop trigger if exists squads_team_follow on public.squads;
create trigger squads_team_follow after update of team_id on public.squads
  for each row execute function public.squad_team_follow_squad();

-- A new real squad in 'squads' mode gets a team right away.
create or replace function public.squad_gets_team()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.is_practice and new.team_id is null and (select team_mode from public.events where id = new.event_id) = 'squads' then
    perform public.ensure_squad_team(new.id, null);
  end if;
  return null;
end;
$$;
drop trigger if exists squads_get_team on public.squads;
create trigger squads_get_team after insert on public.squads
  for each row execute function public.squad_gets_team();

-- Deleting a squad deletes its generated team when nobody else uses it.
create or replace function public.squad_team_cleanup()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Its shooters are no longer in a squad, so (each squad being a team) no longer on a team.
  if old.team_id is not null and (select team_mode from public.events where id = old.event_id) = 'squads' then
    update public.shooters s set team_id = null
    where s.team_id = old.team_id and not exists (select 1 from public.squad_members m where m.shooter_id = s.id);
  end if;
  if old.team_id is not null
     and not exists (select 1 from public.shooters s where s.team_id = old.team_id)
     and not exists (select 1 from public.squads q where q.team_id = old.team_id) then
    delete from public.teams where id = old.team_id;
  end if;
  return null;
end;
$$;
drop trigger if exists squads_team_cleanup on public.squads;
create trigger squads_team_cleanup after delete on public.squads
  for each row execute function public.squad_team_cleanup();

-- Team name changes show on squad cards: mark the squad for reprinting.
create or replace function public.touch_team_squad()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update public.squads set changed_at = clock_timestamp() where team_id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists teams_touch_squad on public.teams;
create trigger teams_touch_squad after update of name on public.teams
  for each row execute function public.touch_team_squad();

-- In 'squads' mode the team is set by the squad, so editing a shooter keeps it.
create or replace function public.keep_squad_team()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_team uuid;
  v_found boolean;
begin
  if (select team_mode from public.events where id = new.event_id) = 'squads' then
    select q.team_id, true into v_team, v_found
    from public.squad_members m join public.squads q on q.id = m.squad_id
    where m.shooter_id = new.id and not q.is_practice;
    if v_found then
      new.team_id := v_team;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists shooters_keep_squad_team on public.shooters;
create trigger shooters_keep_squad_team before update of team_id on public.shooters
  for each row execute function public.keep_squad_team();

-- ---------------------------------------------------------------------------
-- Organizer actions
-- ---------------------------------------------------------------------------

-- Changes how teams work; refused once anyone in the event has a score.
create or replace function public.set_team_mode(p_event uuid, p_mode text)
returns void language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_name text;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who run this event can change that.' using errcode = '42501';
  end if;
  if p_mode not in ('squads', 'separate', 'none') then
    raise exception 'Unknown team setting.' using errcode = '22023';
  end if;
  if (select team_mode from public.events where id = p_event) = p_mode then
    return;
  end if;
  if exists (select 1 from public.score_events s where s.event_id = p_event) then
    raise exception 'Scoring has started, so how teams work can''t change any more.' using errcode = '22023';
  end if;

  update public.events set team_mode = p_mode where id = p_event;

  if p_mode = 'squads' then
    -- Each squad's team: the team most of its shooters were on (if no other squad took it),
    -- else a generated name.
    for r in select q.id, q.number from public.squads q where q.event_id = p_event and not q.is_practice order by q.number loop
      select t.name into v_name
      from public.squad_members m join public.shooters s on s.id = m.shooter_id join public.teams t on t.id = s.team_id
      where m.squad_id = r.id
        and not exists (select 1 from public.squads q2 where q2.team_id = t.id and q2.id <> r.id)
      group by t.name order by count(*) desc, t.name limit 1;
      update public.squads set team_id = null where id = r.id;
      perform public.ensure_squad_team(r.id, v_name);
      v_name := null;
    end loop;
  else
    update public.squads set team_id = null where event_id = p_event;
  end if;

  perform public.request_standings_build(p_event);
end;
$$;

-- Renames a squad's team (squads mode).
create or replace function public.rename_squad_team(p_squad uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.squads := public.require_squad_admin(p_squad);
  v_name text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v_name = '' then
    raise exception 'Give the team a name.' using errcode = '22023';
  end if;
  if length(v_name) > 40 then
    raise exception 'Team names can be up to 40 characters.' using errcode = '22023';
  end if;
  if exists (select 1 from public.teams t where t.event_id = v.event_id and lower(t.name) = lower(v_name) and t.id is distinct from v.team_id) then
    raise exception 'Another team is already called %.', v_name using errcode = '22023';
  end if;
  if v.team_id is null then
    perform public.ensure_squad_team(p_squad, v_name);
  else
    update public.teams set name = v_name where id = v.team_id;
  end if;
  perform public.request_standings_build(v.event_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Import: in 'squads' mode the Team column decides the squad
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
  v_mode text;
  v_team_name text;
  v_squad_no int;
  v_size int;
  v_old_team uuid;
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
  select team_mode, squad_size into v_mode, v_size from public.events where id = p_event;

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

  -- Each squad is a team: one squad number can't hold two different teams.
  if v_mode = 'squads' then
    errors := errors || coalesce((
      select jsonb_agg(jsonb_build_object('row', x.ord, 'message', format('Squad %s is listed with two teams ("%s" and "%s"); each squad is one team.', x.squad, x.first_team, x.team)))
      from (
        select e.ord, e.v ->> 'squad' as squad, trim(e.v ->> 'team') as team,
               first_value(trim(e.v ->> 'team')) over (partition by e.v ->> 'squad' order by e.ord) as first_team
        from jsonb_array_elements(p_rows) with ordinality as e(v, ord)
        where coalesce(e.v ->> 'squad', '') <> '' and coalesce(trim(e.v ->> 'team'), '') <> ''
      ) x where lower(x.team) <> lower(x.first_team)), '[]'::jsonb);
  end if;

  if jsonb_array_length(errors) > 0 then
    return jsonb_build_object('ok', false, 'errors', errors);
  end if;

  select count(*) into v_teams_before from public.teams where event_id = p_event;
  select count(*) into v_squads_before from public.squads where event_id = p_event;

  -- Pass 2: save what's new.
  for r in select * from jsonb_array_elements(p_rows) loop
    v_div := null; v_team := null; v_squad := null; v_old_team := null;
    v_ref := nullif(trim(coalesce(r ->> 'registration_ref', '')), '');
    v_team_name := nullif(trim(coalesce(r ->> 'team', '')), '');
    v_squad_no := case when coalesce(r ->> 'squad', '') <> '' then (r ->> 'squad')::int end;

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

    if v_mode = 'squads' then
      -- The team decides the squad: its existing squad, the squad number given, or the next number.
      if v_team_name is not null then
        select q.id into v_squad from public.squads q join public.teams t on t.id = q.team_id
        where q.event_id = p_event and lower(t.name) = lower(v_team_name);
        if v_squad is null then
          insert into public.teams (event_id, name) values (p_event, v_team_name) on conflict (event_id, name) do nothing;
          select t.id into v_team from public.teams t where t.event_id = p_event and lower(t.name) = lower(v_team_name) limit 1;
          -- The squad number given, if that squad is free (empty); otherwise the next number.
          if v_squad_no is not null then
            select q.id, q.team_id into v_squad, v_old_team from public.squads q where q.event_id = p_event and q.number = v_squad_no;
            if v_squad is not null and exists (select 1 from public.squad_members m where m.squad_id = v_squad) then
              v_squad := null;
              v_squad_no := null;
            end if;
          end if;
          if v_squad is null then
            if v_squad_no is null then
              select coalesce(max(number), 0) + 1 into v_squad_no from public.squads where event_id = p_event and not is_practice;
            end if;
            insert into public.squads (event_id, number, team_id) values (p_event, v_squad_no, v_team) returning id into v_squad;
          else
            update public.squads set team_id = v_team where id = v_squad;
            if v_old_team is not null and v_old_team <> v_team
               and not exists (select 1 from public.squads q where q.team_id = v_old_team)
               and not exists (select 1 from public.shooters s where s.team_id = v_old_team) then
              delete from public.teams where id = v_old_team;
            end if;
          end if;
          v_team := null;
        end if;
      elsif v_squad_no is not null then
        insert into public.squads (event_id, number) values (p_event, v_squad_no) on conflict (event_id, number) do nothing;
        select q.id into v_squad from public.squads q where q.event_id = p_event and q.number = v_squad_no;
      end if;
    else
      if v_mode = 'separate' and v_team_name is not null then
        insert into public.teams (event_id, name) values (p_event, v_team_name) on conflict (event_id, name) do nothing;
        select t.id into v_team from public.teams t where t.event_id = p_event and t.name = v_team_name;
      end if;
      if v_squad_no is not null then
        insert into public.squads (event_id, number) values (p_event, v_squad_no) on conflict (event_id, number) do nothing;
        select q.id into v_squad from public.squads q where q.event_id = p_event and q.number = v_squad_no;
      end if;
    end if;

    insert into public.shooters (event_id, first_name, last_name, is_minor, division_id, team_id, registration_ref)
    values (p_event, trim(r ->> 'first_name'), trim(coalesce(r ->> 'last_name', '')),
            coalesce((r ->> 'is_minor')::boolean, false), v_div, v_team, v_ref)
    returning id into v_shooter;

    if coalesce(r ->> 'email', '') <> '' or coalesce(r ->> 'phone', '') <> '' then
      insert into public.shooter_contacts (shooter_id, event_id, email, phone)
      values (v_shooter, p_event, nullif(trim(coalesce(r ->> 'email', '')), ''), nullif(trim(coalesce(r ->> 'phone', '')), ''));
    end if;

    if v_squad is not null then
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
    'squads_created', (select count(*) from public.squads where event_id = p_event) - v_squads_before,
    -- Squads over the squad size, to correct (the import isn't blocked).
    'oversized', coalesce((
      select jsonb_agg(jsonb_build_object('number', q.number, 'team', t.name, 'count', c.n) order by q.number)
      from public.squads q
      left join public.teams t on t.id = q.team_id
      join lateral (select count(*) as n from public.squad_members m join public.shooters s on s.id = m.shooter_id
                    where m.squad_id = q.id and s.withdrawn_at is null) c on true
      where q.event_id = p_event and not q.is_practice and c.n > v_size), '[]'::jsonb)
  );
end;
$$;

-- Auto-squad plans: new squads get a team as they're created (trigger above).

revoke all on function public.squad_team_names(), public.next_squad_team_name(uuid, int), public.ensure_squad_team(uuid, text),
  public.squad_team_follow_members(), public.squad_team_follow_squad(), public.squad_gets_team(), public.squad_team_cleanup(),
  public.touch_team_squad(), public.keep_squad_team(), public.practice_no_teams()
  from public, anon, authenticated;
revoke all on function public.set_team_mode(uuid, text), public.rename_squad_team(uuid, text) from public, anon;
grant execute on function public.set_team_mode(uuid, text), public.rename_squad_team(uuid, text) to authenticated;
