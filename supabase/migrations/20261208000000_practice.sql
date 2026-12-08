-- Practice tracker for the Poth Shooting Sports members area.
--
-- * club_members is the team roster that lasts across practices and events.
-- * Coaches and board members are invited by email (club_invites); parents are linked to
--   their shooters by email (guardians). Both turn into access the first time that person
--   signs in with a verified email (claim_club_access).
-- * A practice is an event with kind = 'practice'. Coaches count as organizers on every
--   practice, so no join code or PIN is needed.
-- * A practice holds any number of rounds. Each round is a course with a game type and its
--   own stations; every station carries a description of each target (target_meta), so
--   scores can be broken down by post, house and pair.
-- * Scorers can tag why a target was missed. A "malfunction" tag logs a gun or ammo problem:
--   it never counts, and the target is thrown again.
-- * members_practice_data() is the one read path for the team site. It returns only what the
--   signed-in person may see: coaches and board see everyone, parents see only their own
--   shooters, everyone else sees nothing. Names are always "First L.".

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.club_role as enum ('coach', 'board');
create type public.game_type as enum (
  'trap_singles', 'trap_handicap', 'trap_doubles', 'skeet', 'skeet_doubles', 'sporting', 'five_stand', 'fitasc'
);
create type public.miss_tag as enum ('behind', 'ahead', 'over', 'under', 'malfunction');

-- ---------------------------------------------------------------------------
-- Roster and access
-- ---------------------------------------------------------------------------
create table public.club_members (
  id uuid primary key default gen_random_uuid(),
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null default '',
  is_minor boolean not null default true,
  division text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.club_staff (
  user_id uuid not null,
  role public.club_role not null,
  email text not null default '',
  display_name text not null default '',
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table public.club_invites (
  email text not null check (email = lower(trim(email)) and email like '%_@_%'),
  role public.club_role not null,
  invited_at timestamptz not null default now(),
  primary key (email, role)
);

create table public.guardians (
  member_id uuid not null references public.club_members on delete cascade,
  email text not null check (email = lower(trim(email)) and email like '%_@_%'),
  user_id uuid,
  primary key (member_id, email)
);
create index guardians_user_idx on public.guardians (user_id);
create index guardians_email_idx on public.guardians (email);

-- The caller's email, only once it has been verified.
create or replace function public.verified_email()
returns text language sql stable security definer set search_path = public, auth as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null and not public.is_anonymous_user();
$$;

create or replace function public.has_club_role(p_roles public.club_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select not public.is_anonymous_user() and exists (
    select 1 from public.club_staff s where s.user_id = auth.uid() and s.role = any (p_roles)
  );
$$;

create or replace function public.is_coach()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_club_role(array['coach', 'board']::public.club_role[]);
$$;

create or replace function public.is_board()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_club_role(array['board']::public.club_role[]);
$$;

-- Turn invites and parent links into access for the signed-in person. Safe to call on every sign-in.
create or replace function public.claim_club_access()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := public.verified_email();
begin
  if v_email is not null then
    insert into public.club_staff (user_id, role, email)
    select auth.uid(), i.role, v_email from public.club_invites i where i.email = v_email
    on conflict (user_id, role) do update set email = excluded.email;

    update public.guardians set user_id = auth.uid()
    where email = v_email and user_id is distinct from auth.uid();
  end if;

  return jsonb_build_object(
    'email', v_email,
    'roles', coalesce((select jsonb_agg(s.role order by s.role) from public.club_staff s where s.user_id = auth.uid()), '[]'::jsonb),
    'shooters', (select count(*) from public.guardians g
                 join public.club_members m on m.id = g.member_id
                 where g.user_id = auth.uid() and auth.uid() is not null)
  );
end;
$$;

-- Board: give or take away coach / board access by email. Taking it away also removes the
-- access of anyone who already claimed it with that email.
create or replace function public.set_club_invite(p_email text, p_role public.club_role, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  if not public.is_board() then
    raise exception 'Only board members can change who has coach or board access.' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if p_on then
    insert into public.club_invites (email, role) values (v_email, p_role) on conflict do nothing;
  else
    if p_role = 'board' and (select count(*) from public.club_invites where role = 'board') <= 1
       and exists (select 1 from public.club_invites where role = 'board' and email = v_email) then
      raise exception 'Keep at least one board member.' using errcode = '22023';
    end if;
    delete from public.club_invites where email = v_email and role = p_role;
    delete from public.club_staff where email = v_email and role = p_role;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Practices, rounds and per-target details
-- ---------------------------------------------------------------------------
alter table public.events
  add column kind text not null default 'event' check (kind in ('event', 'practice'));
grant select (kind) on public.events to authenticated;

alter table public.courses
  add column round_no int check (round_no is null or round_no > 0),
  add column game_type public.game_type,
  add column turn_order text not null default 'one-at-a-time' check (turn_order in ('one-at-a-time', 'squad-rotation')),
  add column created_at timestamptz not null default now();
create unique index courses_round_idx on public.courses (event_id, round_no) where round_no is not null;

alter table public.stations
  add column target_meta jsonb not null default '[]'::jsonb check (jsonb_typeof(target_meta) = 'array');

alter table public.shooters
  add column member_id uuid references public.club_members on delete set null;
create index shooters_member_idx on public.shooters (member_id);
create unique index shooters_event_member_idx on public.shooters (event_id, member_id) where member_id is not null;

alter table public.score_events
  add column miss_tag public.miss_tag,
  add constraint score_events_miss_tag_check check (miss_tag is null or result = 'miss');

-- Where each shooter started on the line (trap rotations) and their yardage (trap handicap).
create table public.round_entries (
  course_id uuid not null references public.courses on delete cascade,
  shooter_id uuid not null references public.shooters on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  start_post int check (start_post between 1 and 5),
  yardage numeric(3, 1) check (yardage between 16 and 27),
  primary key (course_id, shooter_id)
);

create table public.practice_notes (
  event_id uuid not null references public.events on delete cascade,
  member_id uuid not null references public.club_members on delete cascade,
  note text not null check (length(note) <= 1000),
  author uuid,
  updated_at timestamptz not null default now(),
  primary key (event_id, member_id)
);

-- Coaches count as organizers (every role) on every practice.
create or replace function public.has_role(p_event uuid, p_roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff s
    where s.event_id = p_event and s.user_id = auth.uid() and s.role = any (p_roles)
  ) or (
    public.is_coach() and exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice')
  );
$$;

create or replace function public.my_staff_id(p_event uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select s.id into v_id from public.staff s
  where s.event_id = p_event and s.user_id = auth.uid()
  order by case s.role when 'admin' then 1 when 'referee' then 2 else 3 end
  limit 1;
  -- A coach scoring a practice gets a staff row the first time, so taps say who scored them.
  if v_id is null and public.is_coach() and exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice') then
    insert into public.staff (event_id, user_id, role, display_name)
    values (p_event, auth.uid(), 'admin', coalesce((select nullif(display_name, '') from public.club_staff where user_id = auth.uid() limit 1),
                                                    (select email from public.club_staff where user_id = auth.uid() limit 1), 'Coach'))
    on conflict on constraint staff_event_id_user_id_role_key do update set display_name = excluded.display_name
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Practices never feed the public leaderboards.
create or replace function public.request_standings_build(p_event uuid)
returns void language plpgsql security definer set search_path = public, private as $$
declare
  v_building timestamptz;
  v_url text;
  v_secret text;
begin
  if exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice') then
    return;
  end if;

  insert into public.standings_builds (event_id, requested_at)
  values (p_event, now())
  on conflict (event_id) do update set requested_at = excluded.requested_at
  returning building_since into v_building;

  perform pg_notify('standings', p_event::text);

  if v_building is not null and v_building > now() - interval '60 seconds' then
    return;
  end if;

  select value into v_url from private.settings where key = 'standings_function_url';
  select value into v_secret from private.settings where key = 'standings_function_secret';
  if v_url is null or to_regproc('net.http_post') is null then
    return;
  end if;

  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url,
          jsonb_build_object('event_id', p_event),
          jsonb_build_object('Content-Type', 'application/json', 'x-standings-secret', coalesce(v_secret, ''));
end;
$$;

-- Effective score per target now leaves out gun/ammo problems (the target is thrown again)
-- and carries the miss tag.
create or replace view public.effective_scores
with (security_invoker = true) as
select distinct on (e.shooter_id, e.station_id, e.target_no)
  e.event_id, e.squad_id, e.shooter_id, e.station_id, e.target_no, e.result, e.id, e.server_ts, e.miss_tag
from public.score_events e
where e.kind in ('official', 'paper')
  and e.miss_tag is distinct from 'malfunction'
  and not exists (
    select 1 from public.score_events s
    where s.supersedes_id = e.id and s.kind in ('official', 'paper') and s.miss_tag is distinct from 'malfunction'
  )
order by e.shooter_id, e.station_id, e.target_no, e.server_ts desc, e.id desc;
revoke all on public.effective_scores from anon;

-- Squads at a practice never need confirming, and their stations never lock.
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

-- record_taps: adds miss tags, and practice stations never lock.
create or replace function public.record_taps(p_taps jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t jsonb;
  out jsonb := '[]'::jsonb;
  v_id uuid;
  v_station public.stations;
  v_kind public.score_kind;
  v_result public.score_result;
  v_tag public.miss_tag;
  v_squad uuid;
  v_shooter uuid;
  v_target int;
  v_staff uuid;
  v_is_ref boolean;
  v_locked boolean;
  v_practice boolean;
  v_super public.score_events;
  v_touched uuid[] := '{}';
begin
  if jsonb_typeof(p_taps) <> 'array' then
    raise exception 'p_taps must be a JSON array.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_taps) > 500 then
    raise exception 'Send at most 500 taps per call.' using errcode = '22023';
  end if;

  for t in select * from jsonb_array_elements(p_taps) loop
    begin
      v_locked := false;
      v_super := null;
      v_id := (t ->> 'id')::uuid;
      if exists (select 1 from public.score_events e where e.id = v_id) then
        out := out || jsonb_build_object('id', v_id, 'status', 'duplicate');
        continue;
      end if;

      v_kind := (t ->> 'kind')::public.score_kind;
      v_result := (t ->> 'result')::public.score_result;
      v_tag := nullif(t ->> 'miss_tag', '')::public.miss_tag;
      v_squad := (t ->> 'squad_id')::uuid;
      v_shooter := (t ->> 'shooter_id')::uuid;
      v_target := (t ->> 'target_no')::int;
      select * into v_station from public.stations s where s.id = (t ->> 'station_id')::uuid;
      if v_station.id is null then raise exception 'unknown station'; end if;

      if not public.is_staff(v_station.event_id) then raise exception 'not staff for this event'; end if;
      if (t ->> 'round') is not null
         and (t ->> 'round')::int <> (select e.score_round from public.events e where e.id = v_station.event_id) then
        raise exception 'scores were cleared by the organizer after this tap was made';
      end if;
      select e.kind = 'practice' into v_practice from public.events e where e.id = v_station.event_id;
      v_staff := public.my_staff_id(v_station.event_id);
      v_is_ref := public.has_role(v_station.event_id, array['admin', 'referee']::public.staff_role[]);

      if v_kind = 'paper' and not public.is_admin(v_station.event_id) then
        raise exception 'only admins enter paper scores';
      end if;
      if v_tag is not null and v_result <> 'miss' then
        raise exception 'only a miss can be tagged';
      end if;
      if v_tag = 'malfunction' and (t ->> 'supersedes_id') is not null then
        raise exception 'a gun or ammo problem is logged on its own, not as a correction';
      end if;
      if v_target < 1 or v_target > v_station.target_count then
        raise exception 'target % out of range 1..%', v_target, v_station.target_count;
      end if;
      if not exists (
        select 1 from public.squad_members m join public.squads q on q.id = m.squad_id
        where m.squad_id = v_squad and m.shooter_id = v_shooter and q.event_id = v_station.event_id
      ) then
        raise exception 'shooter is not in this squad';
      end if;

      if (t ->> 'supersedes_id') is not null then
        select * into v_super from public.score_events e where e.id = (t ->> 'supersedes_id')::uuid;
        if v_super.id is null
           or v_super.shooter_id <> v_shooter or v_super.station_id <> v_station.id or v_super.target_no <> v_target then
          raise exception 'supersedes a different target';
        end if;
      end if;

      if v_kind in ('official', 'paper') and not v_practice then
        select exists (
          select 1 from public.station_confirmations c
          where c.squad_id = v_squad and c.station_id = v_station.id
        ) into v_locked;
        if v_locked and not (v_is_ref and (t ->> 'supersedes_id') is not null and length(coalesce(t ->> 'reason', '')) > 0) then
          raise exception 'station already confirmed; a referee correction with a reason is required';
        end if;
      end if;

      insert into public.score_events
        (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind,
         staff_id, device_id, device_ts, supersedes_id, reason, miss_tag)
      values
        (v_id, v_station.event_id, v_shooter, v_station.id, v_squad, v_target,
         v_result, v_kind, v_staff,
         nullif(t ->> 'device_id', '')::uuid, coalesce((t ->> 'device_ts')::timestamptz, now()),
         (t ->> 'supersedes_id')::uuid, nullif(t ->> 'reason', ''), v_tag);

      if v_kind in ('official', 'paper') and v_locked then
        v_touched := array_append(v_touched, v_station.event_id);
      end if;
      out := out || jsonb_build_object('id', v_id, 'status', 'ok');
    exception
      when unique_violation then
        out := out || jsonb_build_object('id', v_id, 'status', 'duplicate');
      when others then
        out := out || jsonb_build_object('id', t ->> 'id', 'status', 'rejected', 'reason', sqlerrm);
    end;
  end loop;

  perform public.request_standings_build(e) from (select distinct unnest(v_touched) as e) x;

  if v_station.id is not null then
    update public.devices set last_seen = now()
    where id = nullif(p_taps -> 0 ->> 'device_id', '')::uuid;
  end if;
  return out;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: start a practice with the shooters who are there, in groups (squads)
-- ---------------------------------------------------------------------------
create or replace function public.create_practice(p_date date, p_name text, p_venue text, p_member_ids uuid[], p_group_size int default 5)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_event uuid;
begin
  if not public.is_coach() then
    raise exception 'Only coaches and board members can start a practice.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Pick the practice date.' using errcode = '22023';
  end if;

  insert into public.events (name, event_date, venue, kind, status, join_code, scorer_pin_hash, referee_pin_hash)
  values (
    coalesce(nullif(trim(p_name), ''), 'Practice'), p_date, nullif(trim(coalesce(p_venue, '')), ''), 'practice', 'live',
    -- Practices are scored by signed-in coaches; the code and PINs exist only because events require them.
    'P' || upper(substr(md5(gen_random_uuid()::text), 1, 9)),
    crypt(gen_random_uuid()::text, gen_salt('bf')), crypt(gen_random_uuid()::text, gen_salt('bf'))
  ) returning id into v_event;

  perform public.add_practice_shooters(v_event, coalesce(p_member_ids, '{}'), p_group_size);
  return v_event;
end;
$$;

-- Add roster members to a practice (late arrivals too). Each goes into the last group that
-- has room, or a new group. Members already at the practice are skipped.
create or replace function public.add_practice_shooters(p_event uuid, p_member_ids uuid[], p_group_size int default 5)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_member public.club_members;
  v_shooter uuid;
  v_squad uuid;
  v_order int;
  v_added int := 0;
  v_size int := greatest(1, least(coalesce(p_group_size, 5), 12));
begin
  if not public.is_admin(p_event) or not exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice') then
    raise exception 'Only coaches can change a practice.' using errcode = '42501';
  end if;

  for v_member in
    select m.* from public.club_members m
    join unnest(p_member_ids) with ordinality as x(id, ord) on x.id = m.id
    order by x.ord
  loop
    continue when exists (select 1 from public.shooters s where s.event_id = p_event and s.member_id = v_member.id);

    insert into public.shooters (event_id, first_name, last_name, is_minor, member_id)
    values (p_event, v_member.first_name, v_member.last_name, v_member.is_minor, v_member.id)
    returning id into v_shooter;

    select q.id into v_squad from public.squads q
    where q.event_id = p_event and not q.is_practice
      and (select count(*) from public.squad_members m where m.squad_id = q.id) < v_size
    order by q.number desc limit 1;
    if v_squad is null then
      insert into public.squads (event_id, number)
      values (p_event, coalesce((select max(number) from public.squads where event_id = p_event), 0) + 1)
      returning id into v_squad;
    end if;
    select coalesce(max(shoot_order), 0) + 1 into v_order from public.squad_members where squad_id = v_squad;
    insert into public.squad_members (squad_id, shooter_id, shoot_order) values (v_squad, v_shooter, v_order);
    v_added := v_added + 1;
  end loop;
  return v_added;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: add a round to a practice
--   p_layout: {turn_order, stations: [{number, name, presentations: [{ord, kind, target_count}], targets: [meta...]}]}
--   (built by standardLayout() in packages/core, optionally edited by the coach)
-- ---------------------------------------------------------------------------
create or replace function public.add_practice_round(p_event uuid, p_game_type public.game_type, p_layout jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_course uuid;
  v_no int;
  v_station uuid;
  s jsonb;
  p jsonb;
  v_count int;
  v_turn text := coalesce(p_layout ->> 'turn_order', 'one-at-a-time');
begin
  if not public.is_admin(p_event) or not exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice') then
    raise exception 'Only coaches can add rounds to a practice.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_layout -> 'stations') <> 'array' or jsonb_array_length(p_layout -> 'stations') = 0 then
    raise exception 'A round needs at least one station.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_layout -> 'stations') > 40 then
    raise exception 'A round can have at most 40 stations.' using errcode = '22023';
  end if;

  select coalesce(max(round_no), 0) + 1 into v_no from public.courses where event_id = p_event;
  insert into public.courses (event_id, name, round_no, game_type, turn_order)
  values (p_event, format('Round %s', v_no), v_no, p_game_type, v_turn)
  returning id into v_course;

  for s in select * from jsonb_array_elements(p_layout -> 'stations') loop
    select coalesce(sum((x ->> 'target_count')::int), 0) into v_count from jsonb_array_elements(s -> 'presentations') x;
    if v_count < 1 or v_count > 50 then
      raise exception 'Station % needs 1 to 50 targets.', s ->> 'number' using errcode = '22023';
    end if;
    if jsonb_typeof(s -> 'targets') <> 'array' or jsonb_array_length(s -> 'targets') <> v_count then
      raise exception 'Station % target details do not match its presentations.', s ->> 'number' using errcode = '22023';
    end if;
    insert into public.stations (event_id, course_id, number, name, target_count, target_meta)
    values (p_event, v_course, (s ->> 'number')::int, coalesce(s ->> 'name', ''), v_count, s -> 'targets')
    returning id into v_station;
    for p in select * from jsonb_array_elements(s -> 'presentations') loop
      if (p ->> 'kind') = 'single' and (p ->> 'target_count')::int <> 1
         or (p ->> 'kind') <> 'single' and (p ->> 'target_count')::int <> 2 then
        raise exception 'Station %: singles throw 1 target and pairs 2.', s ->> 'number' using errcode = '22023';
      end if;
      insert into public.presentations (station_id, ord, kind, target_count)
      values (v_station, (p ->> 'ord')::int, (p ->> 'kind')::public.presentation_kind, (p ->> 'target_count')::int);
    end loop;
  end loop;

  -- Trap: everyone starts on the post matching their place in their group; coaches can change it.
  insert into public.round_entries (course_id, shooter_id, event_id, start_post)
  select v_course, m.shooter_id, p_event, case when p_game_type in ('trap_singles', 'trap_handicap', 'trap_doubles')
                                               then ((m.shoot_order - 1) % 5) + 1 end
  from public.squad_members m join public.squads q on q.id = m.squad_id
  where q.event_id = p_event;

  return v_course;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: everything the team site's members area shows, filtered to the caller
-- ---------------------------------------------------------------------------
create or replace function public.club_display_name(p_first text, p_last text)
returns text language sql immutable as $$
  select trim(regexp_replace(trim(p_first), '\s+', ' ', 'g')
              || case when length(trim(coalesce(p_last, ''))) > 0 then ' ' || upper(left(trim(p_last), 1)) || '.' else '' end);
$$;

create or replace function public.members_practice_data()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_role text;
  v_ids uuid[];
begin
  if auth.uid() is null or public.is_anonymous_user() then
    return jsonb_build_object('role', null, 'members', '[]'::jsonb, 'practices', '[]'::jsonb);
  end if;

  v_role := case
    when public.is_board() then 'board'
    when public.is_coach() then 'coach'
    when exists (select 1 from public.guardians g where g.user_id = auth.uid()) then 'parent'
  end;
  if v_role is null then
    return jsonb_build_object('role', null, 'members', '[]'::jsonb, 'practices', '[]'::jsonb);
  end if;

  if v_role = 'parent' then
    select array_agg(distinct g.member_id) into v_ids from public.guardians g where g.user_id = auth.uid();
  else
    select array_agg(m.id) into v_ids from public.club_members m;
  end if;
  v_ids := coalesce(v_ids, '{}');

  return jsonb_build_object(
    'role', v_role,
    'generated_at', now(),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', public.club_display_name(m.first_name, m.last_name),
        'division', m.division, 'active', m.active) order by m.first_name, m.last_name)
      from public.club_members m where m.id = any (v_ids)), '[]'::jsonb),
    'practices', coalesce((
      select jsonb_agg(p.j order by p.event_date, p.created_at)
      from (
        select e.event_date, e.created_at, jsonb_build_object(
          'id', e.id,
          'date', e.event_date,
          'name', e.name,
          'venue', e.venue,
          'attended', coalesce((select jsonb_agg(sh.member_id) from public.shooters sh
                                where sh.event_id = e.id and sh.member_id = any (v_ids)), '[]'::jsonb),
          'notes', coalesce((select jsonb_object_agg(n.member_id, n.note) from public.practice_notes n
                             where n.event_id = e.id and n.member_id = any (v_ids)), '{}'::jsonb),
          'rounds', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', c.id,
              'no', c.round_no,
              'game_type', c.game_type,
              'turn_order', c.turn_order,
              'stations', (select jsonb_agg(jsonb_build_object('number', st.number, 'name', st.name, 'targets', st.target_meta) order by st.number)
                           from public.stations st where st.course_id = c.id),
              'scores', coalesce((
                select jsonb_agg(sc.j)
                from (
                  select jsonb_build_object(
                    'member', sh.member_id,
                    'start_post', re.start_post,
                    'yardage', re.yardage,
                    -- One character per target in station order: 1 hit, 0 miss, - not scored.
                    'results', string_agg(case es.result when 'hit' then '1' when 'miss' then '0' else '-' end, ''
                                          order by st.number, t.n),
                    -- Miss tags by target position (0-based).
                    'tags', coalesce(jsonb_object_agg((ord.pos - 1)::text, es.miss_tag) filter (where es.miss_tag is not null), '{}'::jsonb),
                    'malfunctions', (select count(*) from public.score_events x
                                     where x.shooter_id = sh.id and x.miss_tag = 'malfunction'
                                       and x.station_id in (select id from public.stations where course_id = c.id))
                  ) as j
                  from public.shooters sh
                  join public.stations st on st.course_id = c.id
                  cross join lateral generate_series(1, st.target_count) as t(n)
                  cross join lateral (select (select coalesce(sum(s2.target_count), 0) from public.stations s2
                                              where s2.course_id = c.id and s2.number < st.number) + t.n as pos) ord
                  left join public.effective_scores es on es.shooter_id = sh.id and es.station_id = st.id and es.target_no = t.n
                  left join public.round_entries re on re.course_id = c.id and re.shooter_id = sh.id
                  where sh.event_id = e.id and sh.member_id = any (v_ids)
                  group by sh.id, sh.member_id, re.start_post, re.yardage
                  having count(es.result) > 0
                ) sc), '[]'::jsonb)
            ) order by c.round_no)
            from public.courses c where c.event_id = e.id and c.round_no is not null), '[]'::jsonb)
        ) as j
        from public.events e
        where e.kind = 'practice'
          and exists (select 1 from public.shooters sh where sh.event_id = e.id and sh.member_id = any (v_ids))
      ) p), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security for the new tables
-- ---------------------------------------------------------------------------
alter table public.club_members enable row level security;
alter table public.club_staff enable row level security;
alter table public.club_invites enable row level security;
alter table public.guardians enable row level security;
alter table public.round_entries enable row level security;
alter table public.practice_notes enable row level security;

create policy club_members_coach on public.club_members for all to authenticated
  using (public.is_coach()) with check (public.is_coach());
create policy guardians_coach on public.guardians for all to authenticated
  using (public.is_coach()) with check (public.is_coach() and user_id is null);
create policy club_staff_read on public.club_staff for select to authenticated
  using (user_id = auth.uid() or public.is_board());
create policy club_invites_board_read on public.club_invites for select to authenticated using (public.is_board());
create policy round_entries_staff_read on public.round_entries for select to authenticated using (public.is_staff(event_id));
create policy round_entries_admin_write on public.round_entries for all to authenticated
  using (public.is_admin(event_id)) with check (public.is_admin(event_id));
create policy practice_notes_coach on public.practice_notes for all to authenticated
  using (public.is_coach() and exists (select 1 from public.events e where e.id = event_id and e.kind = 'practice'))
  with check (public.is_coach() and exists (select 1 from public.events e where e.id = event_id and e.kind = 'practice'));

revoke all on public.club_members, public.club_staff, public.club_invites, public.guardians,
  public.round_entries, public.practice_notes from anon;
-- Access changes only through claim_club_access() and set_club_invite().
revoke insert, update, delete on public.club_staff, public.club_invites from authenticated;

revoke execute on function public.verified_email(), public.has_club_role(public.club_role[]), public.is_coach(), public.is_board(),
  public.claim_club_access(), public.set_club_invite(text, public.club_role, boolean),
  public.create_practice(date, text, text, uuid[], int), public.add_practice_shooters(uuid, uuid[], int),
  public.add_practice_round(uuid, public.game_type, jsonb), public.members_practice_data(), public.club_display_name(text, text)
  from public, anon;
grant execute on function public.is_coach(), public.is_board(),
  public.claim_club_access(), public.set_club_invite(text, public.club_role, boolean),
  public.create_practice(date, text, text, uuid[], int), public.add_practice_shooters(uuid, uuid[], int),
  public.add_practice_round(uuid, public.game_type, jsonb), public.members_practice_data()
  to authenticated;
