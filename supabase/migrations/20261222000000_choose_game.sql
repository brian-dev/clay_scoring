-- Pick or change any game of an event, the first one included (requested by Brian, Dec 18, 2026).
--
-- A new event starts with one game, "Main course", made of the organizer's own stations. Now that
-- game can be given a type (5-Stand, trap, skeet...) like any game added later, and any game can be
-- changed, or turned back into your own stations, until it has scores.
--
--   p_game_type and p_layout (same shape as add_event_game): the game's stations are replaced.
--   both null: keeps the stations, which the organizer can then edit one by one.
-- Station numbers run across the event in game order, so the other games' numbers may move.
create function public.set_event_game(p_course uuid, p_name text, p_game_type public.game_type default null, p_layout jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_course public.courses;
  v_new uuid;
begin
  select * into v_course from public.courses c where c.id = p_course for update;
  if v_course.id is null or not public.is_admin(v_course.event_id) then
    raise exception 'Only the event''s organizers can change games.' using errcode = '42501';
  end if;
  if exists (select 1 from public.events e where e.id = v_course.event_id and e.kind = 'practice') then
    raise exception 'Practices add rounds, not games.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_name, ''))) = 0 then
    raise exception 'Give the game a name.' using errcode = '22023';
  end if;
  if exists (select 1 from public.score_events se join public.stations s on s.id = se.station_id where s.course_id = p_course)
     or exists (select 1 from public.line_rounds r where r.course_id = p_course and r.status <> 'void') then
    raise exception 'This game already has scores. Clear the scores first (Event tab), then change it.' using errcode = '22023';
  end if;

  if p_game_type is null then
    update public.courses set name = trim(p_name), game_type = null, turn_order = 'one-at-a-time', one_scorer = false where id = p_course;
    update public.stations set target_meta = '[]'::jsonb where course_id = p_course;
  else
    -- Build it as a new game (with all of add_event_game's checks), then move its stations in here.
    v_new := public.add_event_game(v_course.event_id, p_name, p_game_type, p_layout);
    delete from public.stations where course_id = p_course;
    update public.stations set course_id = p_course where course_id = v_new;
    update public.courses c set name = n.name, game_type = n.game_type, turn_order = n.turn_order, one_scorer = n.one_scorer
      from public.courses n where c.id = p_course and n.id = v_new;
    delete from public.courses where id = v_new;

    -- 1, 2, 3... across the event, in game order (two steps: numbers are unique).
    update public.stations set number = number + 100000 where event_id = v_course.event_id;
    update public.stations s set number = x.n
      from (select s2.id, row_number() over (order by c.sort_order, c.id, s2.number) as n
            from public.stations s2 join public.courses c on c.id = s2.course_id where s2.event_id = v_course.event_id) x
     where s.id = x.id;
  end if;
  perform public.request_standings_build(v_course.event_id);
end;
$$;
revoke all on function public.set_event_game(uuid, text, public.game_type, jsonb) from public, anon;
grant execute on function public.set_event_game(uuid, text, public.game_type, jsonb) to authenticated;
