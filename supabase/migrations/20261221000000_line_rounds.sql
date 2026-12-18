-- 5-Stand with one scorer, and everything a phone needs to keep scoring with no signal
-- (decided by Brian, Dec 18, 2026).
--
-- * A 5-Stand game (or Compak, which runs the same way) is scored as whole rounds: one scorer puts up
--   to five shooters on the line, one per stand, and the app walks down the line and moves everyone
--   over a stand after each rotation. Set on each game:
--     courses.one_scorer      whole rounds by one scorer (on for new 5-Stand and Compak games)
--     courses.line_pick       'any' registered shooters, or event 'squads' only
--     courses.line_order      'turns' (everyone's single, then everyone's first pair...) or 'stand'
--                             (all of one stand's targets, then the next stand); the scorer can switch
--     courses.reentry         someone may shoot it again; their best round counts
--     courses.counts_overall  (any game) its targets count toward High Overall
-- * A round is saved whole, after every rotation and when it's confirmed, with an id and a revision
--   number made on the phone, so sending it twice or late is harmless. Every version is kept in
--   line_round_log. Once confirmed, only a referee or organizer can change it.
-- * event_pack(): the event's stations, squads, shooters and games in one read. Phones keep it, so a
--   new squad or station can be opened with no signal.

-- ---------------------------------------------------------------------------
-- Settings on each game
-- ---------------------------------------------------------------------------
alter table public.courses
  add column one_scorer boolean not null default false,
  add column line_pick text not null default 'any' check (line_pick in ('any', 'squads')),
  add column line_order text not null default 'turns' check (line_order in ('turns', 'stand')),
  add column reentry boolean not null default false,
  add column counts_overall boolean not null default true;

-- Only games shot from a row of stands can run this way; new ones start with it on.
create function public.course_one_scorer()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.one_scorer := new.game_type in ('five_stand', 'compak')
      and exists (select 1 from public.events e where e.id = new.event_id and e.kind = 'event');
    new.one_scorer := coalesce(new.one_scorer, false);
  elsif new.one_scorer and coalesce(new.game_type::text, '') not in ('five_stand', 'compak') then
    raise exception 'Only 5-Stand and Compak can be scored by one person for the whole line.' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger courses_one_scorer before insert or update of one_scorer, game_type on public.courses
  for each row execute function public.course_one_scorer();
update public.courses c set one_scorer = true
  from public.events e where e.id = c.event_id and e.kind = 'event' and c.game_type in ('five_stand', 'compak');

-- Boards follow these settings.
create function public.course_settings_rebuild()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.request_standings_build(new.event_id);
  return new;
end;
$$;
create trigger courses_settings_rebuild after update of counts_overall, reentry, one_scorer on public.courses
  for each row when (old.counts_overall is distinct from new.counts_overall or old.reentry is distinct from new.reentry
                     or old.one_scorer is distinct from new.one_scorer)
  execute function public.course_settings_rebuild();

-- ---------------------------------------------------------------------------
-- Rounds
-- ---------------------------------------------------------------------------
create table public.line_rounds (
  id uuid primary key,
  event_id uuid not null references public.events on delete cascade,
  course_id uuid not null references public.courses on delete cascade,
  status text not null check (status in ('running', 'final', 'void')),
  rev int not null check (rev > 0),
  shot_order text not null check (shot_order in ('turns', 'stand')),
  started_at timestamptz not null,
  staff_id uuid references public.staff on delete set null,
  device_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index line_rounds_event_idx on public.line_rounds (event_id);
create index line_rounds_course_idx on public.line_rounds (course_id);
create index line_rounds_staff_idx on public.line_rounds (staff_id);

create table public.line_round_shooters (
  round_id uuid not null references public.line_rounds on delete cascade,
  shooter_id uuid not null references public.shooters on delete cascade,
  event_id uuid not null references public.events on delete cascade,
  start_stand int not null check (start_stand between 1 and 40),
  -- Stopped before the end (gave up their spot, gun broke...): the rest stays unscored.
  left_line boolean not null default false,
  -- station id -> one letter per target: H broken, M lost, - not thrown yet
  marks jsonb not null default '{}',
  primary key (round_id, shooter_id),
  unique (round_id, start_stand)
);
create index line_round_shooters_shooter_idx on public.line_round_shooters (shooter_id);
create index line_round_shooters_event_idx on public.line_round_shooters (event_id);

create table public.line_round_log (
  id bigint generated always as identity primary key,
  round_id uuid not null references public.line_rounds on delete cascade,
  rev int not null,
  staff_id uuid references public.staff on delete set null,
  reason text,
  body jsonb not null,
  saved_at timestamptz not null default now()
);
create index line_round_log_round_idx on public.line_round_log (round_id);
create index line_round_log_staff_idx on public.line_round_log (staff_id);

alter table public.line_rounds enable row level security;
alter table public.line_round_shooters enable row level security;
alter table public.line_round_log enable row level security;
revoke all on public.line_rounds, public.line_round_shooters, public.line_round_log from anon, authenticated;
grant select on public.line_rounds, public.line_round_shooters to authenticated;
create policy line_rounds_staff_read on public.line_rounds for select to authenticated using (public.is_staff(event_id));
create policy line_round_shooters_staff_read on public.line_round_shooters for select to authenticated using (public.is_staff(event_id));

-- Closed events take no rounds (same rules as scores).
create trigger line_rounds_refuse_closed before insert or update on public.line_rounds
  for each row execute function public.refuse_closed_event();

-- Saves one round: {id, course_id, rev, status, order, started_at, round, device_id, reason?,
--   shooters: [{id, stand, left?, marks: {<station id>: "HM-HH"}}]}
create function public.save_line_round(p_round jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p_round ->> 'id')::uuid;
  v_rev int := (p_round ->> 'rev')::int;
  v_status text := p_round ->> 'status';
  v_course public.courses;
  v_old public.line_rounds;
  v_staff uuid;
  v_stands int;
  v_shooters jsonb := coalesce(p_round -> 'shooters', '[]'::jsonb);
  s jsonb;
  m record;
begin
  select * into v_course from public.courses c where c.id = (p_round ->> 'course_id')::uuid;
  if v_course.id is null or not public.is_staff(v_course.event_id) then
    raise exception 'Join the event before scoring.' using errcode = '42501';
  end if;
  if not v_course.one_scorer then
    raise exception '% isn''t set up for one scorer. The organizer can change that under Games & stations.', v_course.name using errcode = '22023';
  end if;
  if (p_round ->> 'round') is not null
     and (p_round ->> 'round')::int <> (select e.score_round from public.events e where e.id = v_course.event_id) then
    raise exception 'scores were cleared by the organizer after this round was started' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_id::text, 0));
  select * into v_old from public.line_rounds r where r.id = v_id;
  if v_old.id is not null then
    if v_old.course_id <> v_course.id then
      raise exception 'That round belongs to another game.' using errcode = '22023';
    end if;
    if v_rev <= v_old.rev then
      return jsonb_build_object('status', 'duplicate', 'rev', v_old.rev);
    end if;
    if v_old.status <> 'running' and not public.has_role(v_course.event_id, array['admin', 'referee']::public.staff_role[]) then
      raise exception 'This round is already confirmed. Only a referee or an organizer can change it.' using errcode = '42501';
    end if;
  end if;

  select count(*) into v_stands from public.stations st where st.course_id = v_course.id;
  if jsonb_typeof(v_shooters) <> 'array' or jsonb_array_length(v_shooters) < 1 or jsonb_array_length(v_shooters) > v_stands then
    raise exception 'A round has 1 to % shooters.', v_stands using errcode = '22023';
  end if;
  for s in select * from jsonb_array_elements(v_shooters) loop
    if not exists (select 1 from public.shooters sh where sh.id = (s ->> 'id')::uuid and sh.event_id = v_course.event_id) then
      raise exception 'A shooter in this round is no longer in the event.' using errcode = '22023';
    end if;
    if (s ->> 'stand')::int not between 1 and v_stands then
      raise exception 'Stands run from 1 to %.', v_stands using errcode = '22023';
    end if;
    for m in select key, value from jsonb_each_text(coalesce(s -> 'marks', '{}'::jsonb)) loop
      if not exists (select 1 from public.stations st
                     where st.id = m.key::uuid and st.course_id = v_course.id and length(m.value) = st.target_count)
         or m.value !~ '^[HM-]+$' then
        raise exception 'The scores don''t match this game''s stands.' using errcode = '22023';
      end if;
    end loop;
    if v_status = 'final' and not coalesce((s ->> 'left')::boolean, false) and exists (
      select 1 from public.stations st where st.course_id = v_course.id
        and coalesce(s -> 'marks' ->> st.id::text, '-') like '%-%') then
      raise exception 'Some targets still need a score before confirming.' using errcode = '22023';
    end if;
  end loop;

  v_staff := public.my_staff_id(v_course.event_id);
  insert into public.line_rounds (id, event_id, course_id, status, rev, shot_order, started_at, staff_id, device_id)
  values (v_id, v_course.event_id, v_course.id, v_status, v_rev, p_round ->> 'order',
          least(coalesce((p_round ->> 'started_at')::timestamptz, now()), now()), v_staff, nullif(p_round ->> 'device_id', '')::uuid)
  on conflict (id) do update set status = excluded.status, rev = excluded.rev, shot_order = excluded.shot_order, updated_at = now();
  delete from public.line_round_shooters where round_id = v_id;
  insert into public.line_round_shooters (round_id, shooter_id, event_id, start_stand, left_line, marks)
  select v_id, (x ->> 'id')::uuid, v_course.event_id, (x ->> 'stand')::int, coalesce((x ->> 'left')::boolean, false), coalesce(x -> 'marks', '{}'::jsonb)
  from jsonb_array_elements(v_shooters) x;
  insert into public.line_round_log (round_id, rev, staff_id, reason, body)
  values (v_id, v_rev, v_staff, nullif(trim(p_round ->> 'reason'), ''), p_round);

  perform public.request_standings_build(v_course.event_id);
  return jsonb_build_object('status', 'ok', 'rev', v_rev);
end;
$$;

-- ---------------------------------------------------------------------------
-- What phones load: one station, one squad, or the whole event
-- ---------------------------------------------------------------------------
create function public.station_payload(p_station uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'event_id', st.event_id,
    'turn_order', case when c.turn_order = 'squad-rotation' then 'squad-rotation' else e.turn_order::text end,
    'score_round', e.score_round,
    'game', case when (select count(*) from public.courses c2 where c2.event_id = st.event_id
                         and exists (select 1 from public.stations s2 where s2.course_id = c2.id)) > 1
                 then jsonb_build_object('id', c.id, 'name', c.name, 'game_type', c.game_type) end,
    'line_game', case when c.one_scorer then c.id end,
    'station', jsonb_build_object(
      'id', st.id, 'number', st.number, 'name', st.name,
      'target_count', st.target_count,
      'targets', st.target_meta,
      'turn_order', case when c.turn_order = 'squad-rotation' then 'squad-rotation' end,
      'presentations', coalesce((
        select jsonb_agg(jsonb_build_object('ord', p.ord, 'kind', p.kind, 'target_count', p.target_count) order by p.ord)
        from public.presentations p where p.station_id = st.id), '[]'::jsonb)))
  from public.stations st join public.courses c on c.id = st.course_id join public.events e on e.id = st.event_id
  where st.id = p_station;
$$;

create function public.squad_payload(p_squad uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', q.id, 'number', q.number, 'is_practice', q.is_practice,
    'turn_order', e.turn_order, 'score_round', e.score_round,
    'shooters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sh.id, 'first_name', sh.first_name, 'last_name', sh.last_name,
        'is_minor', sh.is_minor, 'shoot_order', m.shoot_order) order by m.shoot_order)
      from public.squad_members m join public.shooters sh on sh.id = m.shooter_id
      where m.squad_id = q.id and sh.withdrawn_at is null), '[]'::jsonb))
  from public.squads q join public.events e on e.id = q.event_id
  where q.id = p_squad;
$$;

create or replace function public.start_station_session(p_station_token text, p_device_id uuid, p_app_version text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_station public.stations;
begin
  select * into v_station from public.stations s where s.qr_token = p_station_token;
  if v_station.id is null then
    raise exception 'Unknown station code.' using errcode = '22023';
  end if;
  if not public.is_staff(v_station.event_id) then
    raise exception 'Join the event before scoring.' using errcode = '42501';
  end if;
  insert into public.devices (id, event_id, staff_id, station_id, app_version, last_seen)
  values (p_device_id, v_station.event_id, public.my_staff_id(v_station.event_id), v_station.id, p_app_version, now())
  on conflict (id) do update
    set staff_id = excluded.staff_id, station_id = excluded.station_id,
        app_version = excluded.app_version, last_seen = now();
  return public.station_payload(v_station.id);
end;
$$;

create or replace function public.squad_by_token(p_squad_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_squad public.squads;
begin
  select * into v_squad from public.squads q where q.qr_token = p_squad_token;
  if v_squad.id is null or not public.is_staff(v_squad.event_id) then
    raise exception 'Unknown squad card.' using errcode = '22023';
  end if;
  return public.squad_payload(v_squad.id);
end;
$$;

create function public.event_pack(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff(p_event) then
    raise exception 'Join the event before scoring.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'event_id', p_event,
    'score_round', (select e.score_round from public.events e where e.id = p_event),
    'stations', coalesce((select jsonb_agg(jsonb_build_object('token', s.qr_token, 'data', public.station_payload(s.id)) order by s.number)
                          from public.stations s where s.event_id = p_event), '[]'::jsonb),
    'squads', coalesce((select jsonb_agg(jsonb_build_object('token', q.qr_token, 'data', public.squad_payload(q.id)) order by q.number)
                        from public.squads q where q.event_id = p_event), '[]'::jsonb),
    'shooters', coalesce((
      select jsonb_agg(jsonb_build_object('id', sh.id, 'first_name', sh.first_name, 'last_name', sh.last_name, 'is_minor', sh.is_minor,
                                          'squad', (select q.number from public.squad_members m join public.squads q on q.id = m.squad_id where m.shooter_id = sh.id))
                       order by sh.last_name, sh.first_name)
      from public.shooters sh where sh.event_id = p_event and sh.withdrawn_at is null
        and not exists (select 1 from public.squad_members m join public.squads q on q.id = m.squad_id where m.shooter_id = sh.id and q.is_practice)), '[]'::jsonb),
    'line_games', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'pick', c.line_pick, 'order', c.line_order, 'reentry', c.reentry,
        'stations', (select jsonb_agg(s.id order by s.number) from public.stations s where s.course_id = c.id),
        'shot', coalesce((select jsonb_object_agg(x.shooter_id, x.n) from (
                  select rs.shooter_id, count(*) n from public.line_round_shooters rs join public.line_rounds r on r.id = rs.round_id
                  where r.course_id = c.id and r.status <> 'void' group by 1) x), '{}'::jsonb))
        order by c.sort_order)
      from public.courses c where c.event_id = p_event and c.one_scorer
        and exists (select 1 from public.stations s where s.course_id = c.id)), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- Rounds are scores too: clearing, removing a game, deleting a shooter
-- ---------------------------------------------------------------------------
create or replace function public.clear_event_scores(p_event_id uuid, p_confirm_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_event public.events;
  v_scores int;
  v_confirmations int;
  v_disputes int;
  v_rounds int;
begin
  if not public.is_admin(p_event_id) then
    raise exception 'Only an event admin can clear scores.' using errcode = '42501';
  end if;
  select * into v_event from public.events e where e.id = p_event_id for update;
  if v_event.status = 'locked' then
    raise exception 'Results are locked. Change the event status before clearing scores.' using errcode = '22023';
  end if;
  if upper(trim(coalesce(p_confirm_code, ''))) <> v_event.join_code then
    raise exception 'Type the event code to confirm.' using errcode = '22023';
  end if;

  delete from public.disputes where event_id = p_event_id;
  get diagnostics v_disputes = row_count;
  delete from public.station_confirmations where event_id = p_event_id;
  get diagnostics v_confirmations = row_count;
  delete from public.score_events where event_id = p_event_id;
  get diagnostics v_scores = row_count;
  delete from public.line_rounds where event_id = p_event_id;
  get diagnostics v_rounds = row_count;

  update public.events
     set score_round = score_round + 1, scores_cleared_at = now()
   where id = p_event_id;

  perform public.request_standings_build(p_event_id);

  return jsonb_build_object('scores', v_scores, 'confirmations', v_confirmations, 'disputes', v_disputes, 'rounds', v_rounds,
                            'round', v_event.score_round + 1);
end;
$$;

create or replace function public.delete_event_game(p_course uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event uuid;
begin
  select c.event_id into v_event from public.courses c where c.id = p_course;
  if v_event is null or not public.is_admin(v_event) then
    raise exception 'Only the event''s organizers can remove games.' using errcode = '42501';
  end if;
  if (select count(*) from public.courses c where c.event_id = v_event) = 1 then
    raise exception 'An event needs at least one game.' using errcode = '22023';
  end if;
  if exists (select 1 from public.score_events se join public.stations s on s.id = se.station_id where s.course_id = p_course)
     or exists (select 1 from public.line_rounds r where r.course_id = p_course and r.status <> 'void') then
    raise exception 'This game already has scores. Clear the scores first (Event tab), then remove it.' using errcode = '22023';
  end if;
  delete from public.courses c where c.id = p_course;
end $$;

create function public.keep_shooters_with_rounds()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- When the whole event is being deleted its row is already gone, and everything goes with it.
  if exists (select 1 from public.events e where e.id = old.event_id)
     and exists (select 1 from public.line_round_shooters rs join public.line_rounds r on r.id = rs.round_id
                 where rs.shooter_id = old.id and r.status <> 'void') then
    raise exception '% already has scores. Withdraw them instead.', public.shooter_label(old) using errcode = '22023';
  end if;
  return old;
end;
$$;
create trigger shooters_keep_with_rounds before delete on public.shooters for each row execute function public.keep_shooters_with_rounds();

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
revoke all on function public.course_one_scorer(), public.course_settings_rebuild(), public.keep_shooters_with_rounds(),
  public.station_payload(uuid), public.squad_payload(uuid) from public, anon, authenticated;
revoke all on function public.save_line_round(jsonb), public.event_pack(uuid) from public, anon;
grant execute on function public.save_line_round(jsonb), public.event_pack(uuid) to authenticated;
