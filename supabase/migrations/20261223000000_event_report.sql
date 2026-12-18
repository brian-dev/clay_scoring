-- Shoot report (decided by Brian, Dec 18, 2026): a report on each event once it's locked, for its
-- organizers only: turnout, winners, stations and targets, how the day ran, side games and the money
-- they took in, and the club's earlier shoots. Practices don't get one.
--
-- event_report() hands over the raw records; the app works out the numbers with the same scoring code
-- as the boards (apps/web/src/report/report.ts). Nothing is stored, so reopening and locking again
-- gives an up-to-date report. Contact details, ages and the under-18 flag are never in it.

alter table public.events add column locked_at timestamptz;

create function public.stamp_event_locked()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'locked' then
    new.locked_at := case when tg_op = 'UPDATE' and old.status = 'locked' then old.locked_at else now() end;
  else
    new.locked_at := null;
  end if;
  return new;
end;
$$;
create trigger events_stamp_locked before insert or update of status on public.events
  for each row execute function public.stamp_event_locked();
revoke all on function public.stamp_event_locked() from public, anon, authenticated;

create function public.event_report(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  e public.events;
begin
  if not public.is_admin(p_event) then
    raise exception 'Only the people who organize this event can see its report.' using errcode = '42501';
  end if;
  select * into e from public.events where id = p_event;
  if e.kind <> 'event' then
    raise exception 'Practices don''t have a shoot report.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'event', jsonb_build_object('id', e.id, 'name', e.name, 'venue', e.venue, 'event_date', e.event_date, 'status', e.status,
      'locked_at', e.locked_at, 'tie_break', e.tie_break, 'lewis_groups', e.lewis_groups, 'team_best_n', e.team_best_n,
      'adult_name_format', e.adult_name_format, 'team_mode', e.team_mode),
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'game_type', c.game_type, 'sort_order', c.sort_order,
        'one_scorer', c.one_scorer, 'reentry', c.reentry, 'counts_overall', c.counts_overall) order by c.sort_order, c.id)
      from public.courses c where c.event_id = p_event), '[]'::jsonb),
    'stations', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'number', s.number, 'name', s.name, 'target_count', s.target_count, 'game_id', s.course_id,
        'presentations', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'target_count', p.target_count) order by p.ord)
                                   from public.presentations p where p.station_id = s.id), '[]'::jsonb)) order by s.number)
      from public.stations s where s.event_id = p_event), '[]'::jsonb),
    'divisions', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'sort_order', d.sort_order, 'awards_depth', d.awards_depth) order by d.sort_order)
      from public.divisions d where d.event_id = p_event), '[]'::jsonb),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name)) from public.teams t where t.event_id = p_event), '[]'::jsonb),
    'shooters', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'first_name', s.first_name, 'last_name', s.last_name,
        'division_id', s.division_id, 'team_id', s.team_id, 'withdrawn', s.withdrawn_at is not null, 'checked_in', s.checked_in_at is not null))
      from public.shooters s where s.event_id = p_event), '[]'::jsonb),
    'squads', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'number', q.number, 'is_practice', q.is_practice, 'team_id', q.team_id,
        'members', coalesce((select jsonb_agg(m.shooter_id order by m.shoot_order) from public.squad_members m where m.squad_id = q.id), '[]'::jsonb)) order by q.number)
      from public.squads q where q.event_id = p_event), '[]'::jsonb),
    -- Scores that still count, oldest first, kept small: [shooter, station, target, 1 = broken, saved,
    -- scored, squad, staff, 1 = replaced an earlier score, 1 = corrected with a reason]. The scored time
    -- is the phone's, unless its clock runs ahead.
    'scores', coalesce((select jsonb_agg(jsonb_build_array(x.shooter_id, x.station_id, x.target_no, (x.result = 'hit')::int,
        extract(epoch from x.server_ts)::bigint, extract(epoch from least(x.device_ts, x.server_ts))::bigint, x.squad_id, x.staff_id,
        (x.supersedes_id is not null)::int, (nullif(trim(x.reason), '') is not null)::int) order by x.server_ts, x.id)
      from public.score_events x
      where x.event_id = p_event and x.kind in ('official', 'paper')
        and not exists (select 1 from public.score_events n where n.supersedes_id = x.id and n.kind in ('official', 'paper'))), '[]'::jsonb),
    'confirmations', coalesce((select jsonb_agg(jsonb_build_object('squad_id', c.squad_id, 'station_id', c.station_id, 'status', c.status, 'staff_id', c.confirmed_by))
      from public.station_confirmations c where c.event_id = p_event), '[]'::jsonb),
    'disputes', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'shooter_id', d.shooter_id, 'station_id', d.station_id,
        'open', d.resolved_at is null, 'resolution', d.resolution)) from public.disputes d where d.event_id = p_event), '[]'::jsonb),
    'line_rounds', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'game_id', r.course_id, 'status', r.status, 'started_at', r.started_at,
        'ended_at', (select min(l.saved_at) from public.line_round_log l where l.round_id = r.id and l.body ->> 'status' = 'final'),
        'staff_id', r.staff_id, 'corrected', exists (select 1 from public.line_round_log l where l.round_id = r.id and l.reason is not null),
        'shooters', coalesce((select jsonb_agg(jsonb_build_object('id', s.shooter_id, 'stand', s.start_stand, 'left', s.left_line, 'marks', s.marks) order by s.start_stand)
                              from public.line_round_shooters s where s.round_id = r.id), '[]'::jsonb)) order by r.started_at)
      from public.line_rounds r where r.event_id = p_event and r.status <> 'void'), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'role', s.role)) from public.staff s where s.event_id = p_event), '[]'::jsonb),
    'side_games', public.side_games_data(p_event, true),
    -- The club's finished shoots before this one. The app reads each one's public standings file.
    'past', coalesce((select jsonb_agg(to_jsonb(y) order by y.date desc) from (
        select p.id, p.name, coalesce(p.event_date, p.created_at::date) as date,
               (select coalesce(sum(m.amount), 0) from public.side_game_payments m where m.event_id = p.id) as side_money
        from public.events p
        where p.org_id = e.org_id and p.kind = 'event' and p.status = 'locked' and p.deleted_at is null and p.id <> e.id
          and (coalesce(p.event_date, p.created_at::date), p.created_at) < (coalesce(e.event_date, e.created_at::date), e.created_at)
        order by coalesce(p.event_date, p.created_at::date) desc, p.created_at desc limit 6) y), '[]'::jsonb));
end;
$$;
revoke all on function public.event_report(uuid) from public, anon;
grant execute on function public.event_report(uuid) to authenticated;
