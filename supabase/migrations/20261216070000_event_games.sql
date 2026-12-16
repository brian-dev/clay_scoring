-- Events can hold several games (trap, skeet, sporting, 5-Stand, Whizbang...). Each game is a course
-- with its own stations; the event's first course is its custom sporting course. Each game gets its
-- own results and the event keeps a combined High Overall.
--
-- Station numbers stay unique across the event (a new game's stations continue after the highest
-- number), so station signs, countback and the scorer screens never mix up two "station 1"s.

alter table public.courses add column if not exists sort_order int not null default 0;

-- Trap-style games assign each shooter's starting post (practice rounds); wobble trap shoots like trap.
create or replace function public.is_trap_game(p public.game_type)
returns boolean language sql immutable as $$
  select p::text in ('trap_singles', 'trap_handicap', 'trap_doubles', 'wobble_trap');
$$;

-- Adds a game to an event from a layout (same shape as add_practice_round):
--   p_layout: {turn_order, stations: [{name, presentations: [{ord, kind, target_count}], targets: [meta...]}]}
create or replace function public.add_event_game(p_event uuid, p_name text, p_game_type public.game_type, p_layout jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_course uuid;
  v_turn text := coalesce(p_layout ->> 'turn_order', 'one-at-a-time');
  v_next int;
  v_order int;
  v_station uuid;
  st jsonb;
  pr jsonb;
  v_count int;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the event''s organizers can add games.' using errcode = '42501';
  end if;
  if exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice') then
    raise exception 'Practices add rounds, not games.' using errcode = '22023';
  end if;
  if v_turn not in ('one-at-a-time', 'squad-rotation') then
    raise exception 'Unknown turn order.' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_layout -> 'stations', '[]'::jsonb)) = 0 then
    raise exception 'A game needs at least one station.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Give the game a name.' using errcode = '22023';
  end if;

  select coalesce(max(s.number), 0) + 1 into v_next from public.stations s where s.event_id = p_event;
  select coalesce(max(c.sort_order), 0) + 1 into v_order from public.courses c where c.event_id = p_event;

  insert into public.courses (event_id, name, game_type, turn_order, sort_order)
  values (p_event, trim(p_name), p_game_type, v_turn, v_order)
  returning id into v_course;

  for st in select * from jsonb_array_elements(p_layout -> 'stations') loop
    select coalesce(sum((p ->> 'target_count')::int), 0) into v_count from jsonb_array_elements(st -> 'presentations') p;
    if v_count < 1 or v_count > 50 then
      raise exception 'Each station needs 1 to 50 targets.' using errcode = '22023';
    end if;
    insert into public.stations (event_id, course_id, number, name, target_count, target_meta)
    values (p_event, v_course, v_next, coalesce(st ->> 'name', ''), v_count, coalesce(st -> 'targets', '[]'::jsonb))
    returning id into v_station;
    for pr in select * from jsonb_array_elements(st -> 'presentations') loop
      insert into public.presentations (station_id, ord, kind, target_count)
      values (v_station, (pr ->> 'ord')::int, (pr ->> 'kind')::public.presentation_kind, (pr ->> 'target_count')::int);
    end loop;
    v_next := v_next + 1;
  end loop;
  return v_course;
end $$;
revoke all on function public.add_event_game(uuid, text, public.game_type, jsonb) from public, anon;
grant execute on function public.add_event_game(uuid, text, public.game_type, jsonb) to authenticated;

-- Removes a game and its stations. Refused once scores exist there (clear scores first).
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
  if exists (select 1 from public.score_events se join public.stations s on s.id = se.station_id where s.course_id = p_course) then
    raise exception 'This game already has scores. Clear the scores first (Event tab), then remove it.' using errcode = '22023';
  end if;
  delete from public.courses c where c.id = p_course;
end $$;
revoke all on function public.delete_event_game(uuid) from public, anon;
grant execute on function public.delete_event_game(uuid) to authenticated;

-- Renames a game (e.g. "Main course" → "Sporting clays").
create or replace function public.rename_event_game(p_course uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_event uuid;
begin
  select c.event_id into v_event from public.courses c where c.id = p_course;
  if v_event is null or not public.is_admin(v_event) then
    raise exception 'Only the event''s organizers can rename games.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Give the game a name.' using errcode = '22023';
  end if;
  update public.courses set name = trim(p_name) where id = p_course;
end $$;
revoke all on function public.rename_event_game(uuid, text) from public, anon;
grant execute on function public.rename_event_game(uuid, text) to authenticated;

-- Scorer phones: a station in a squad-rotation game (trap, 5-Stand, Whizbang, Compak) is scored with
-- the whole squad taking turns; other stations follow the event's turn order. The phone also learns
-- the game's name and what each target is (post, house, pair).
create or replace function public.start_station_session(p_station_token text, p_device_id uuid, p_app_version text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_station public.stations;
  v_course public.courses;
  v_staff uuid;
  v_games int;
begin
  select * into v_station from public.stations s where s.qr_token = p_station_token;
  if v_station.id is null then
    raise exception 'Unknown station code.' using errcode = '22023';
  end if;
  if not public.is_staff(v_station.event_id) then
    raise exception 'Join the event before scoring.' using errcode = '42501';
  end if;
  v_staff := public.my_staff_id(v_station.event_id);
  select * into v_course from public.courses c where c.id = v_station.course_id;
  select count(*) into v_games from public.courses c where c.event_id = v_station.event_id
    and exists (select 1 from public.stations s where s.course_id = c.id);

  insert into public.devices (id, event_id, staff_id, station_id, app_version, last_seen)
  values (p_device_id, v_station.event_id, v_staff, v_station.id, p_app_version, now())
  on conflict (id) do update
    set staff_id = excluded.staff_id, station_id = excluded.station_id,
        app_version = excluded.app_version, last_seen = now();

  return jsonb_build_object(
    'event_id', v_station.event_id,
    'turn_order', case when v_course.turn_order = 'squad-rotation' then 'squad-rotation'
                       else (select e.turn_order::text from public.events e where e.id = v_station.event_id) end,
    'score_round', (select e.score_round from public.events e where e.id = v_station.event_id),
    'game', case when v_games > 1 then jsonb_build_object('id', v_course.id, 'name', v_course.name, 'game_type', v_course.game_type) end,
    'station', jsonb_build_object(
      'id', v_station.id, 'number', v_station.number, 'name', v_station.name,
      'target_count', v_station.target_count,
      'targets', v_station.target_meta,
      'turn_order', case when v_course.turn_order = 'squad-rotation' then 'squad-rotation' end,
      'presentations', coalesce((
        select jsonb_agg(jsonb_build_object('ord', p.ord, 'kind', p.kind, 'target_count', p.target_count) order by p.ord)
        from public.presentations p where p.station_id = v_station.id), '[]'::jsonb)
    )
  );
end;
$$;
