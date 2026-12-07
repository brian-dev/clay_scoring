-- Clear a shoot's scores (after a practice run or a test) while keeping the event setup:
-- stations, divisions, shooters, teams and squads stay; score records, station
-- confirmations and disputes go, and the public standings files are rebuilt empty.
--
-- Each clear starts a new scoring round. Phones learn the round when they scan a squad
-- card and stamp it on every tap, so taps queued on a phone from before the clear
-- (e.g. one that was offline) are turned away instead of reappearing as scores.

alter table public.events
  add column score_round int not null default 1,
  add column scores_cleared_at timestamptz;

grant select (score_round, scores_cleared_at) on public.events to authenticated;

create or replace function public.clear_event_scores(p_event_id uuid, p_confirm_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_event public.events;
  v_scores int;
  v_confirmations int;
  v_disputes int;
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

  update public.events
     set score_round = score_round + 1, scores_cleared_at = now()
   where id = p_event_id;

  perform public.request_standings_build(p_event_id);

  return jsonb_build_object('scores', v_scores, 'confirmations', v_confirmations, 'disputes', v_disputes,
                            'round', v_event.score_round + 1);
end;
$$;

revoke execute on function public.clear_event_scores(uuid, text) from public, anon;
grant execute on function public.clear_event_scores(uuid, text) to authenticated;

create or replace function public.record_taps(p_taps jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t jsonb;
  out jsonb := '[]'::jsonb;
  v_id uuid;
  v_station public.stations;
  v_kind public.score_kind;
  v_squad uuid;
  v_shooter uuid;
  v_target int;
  v_staff uuid;
  v_is_ref boolean;
  v_locked boolean;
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
      v_squad := (t ->> 'squad_id')::uuid;
      v_shooter := (t ->> 'shooter_id')::uuid;
      v_target := (t ->> 'target_no')::int;
      select * into v_station from public.stations s where s.id = (t ->> 'station_id')::uuid;
      if v_station.id is null then raise exception 'unknown station'; end if;

      if not public.is_staff(v_station.event_id) then raise exception 'not staff for this event'; end if;
      -- Taps from before the organizer cleared the scores are turned away.
      if (t ->> 'round') is not null
         and (t ->> 'round')::int <> (select e.score_round from public.events e where e.id = v_station.event_id) then
        raise exception 'scores were cleared by the organizer after this tap was made';
      end if;
      v_staff := public.my_staff_id(v_station.event_id);
      v_is_ref := public.has_role(v_station.event_id, array['admin', 'referee']::public.staff_role[]);

      if v_kind = 'paper' and not public.is_admin(v_station.event_id) then
        raise exception 'only admins enter paper scores';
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

      if v_kind in ('official', 'paper') then
        select exists (
          select 1 from public.station_confirmations c
          where c.squad_id = v_squad and c.station_id = v_station.id  -- confirmed, disputed or resolved
        ) into v_locked;
        if v_locked and not (v_is_ref and (t ->> 'supersedes_id') is not null and length(coalesce(t ->> 'reason', '')) > 0) then
          raise exception 'station already confirmed; a referee correction with a reason is required';
        end if;
      end if;

      insert into public.score_events
        (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind,
         staff_id, device_id, device_ts, supersedes_id, reason)
      values
        (v_id, v_station.event_id, v_shooter, v_station.id, v_squad, v_target,
         (t ->> 'result')::public.score_result, v_kind, v_staff,
         nullif(t ->> 'device_id', '')::uuid, coalesce((t ->> 'device_ts')::timestamptz, now()),
         (t ->> 'supersedes_id')::uuid, nullif(t ->> 'reason', ''));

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

  -- Corrections to already-confirmed stations change the standings immediately.
  perform public.request_standings_build(e) from (select distinct unnest(v_touched) as e) x;

  if v_station.id is not null then
    update public.devices set last_seen = now()
    where id = nullif(p_taps -> 0 ->> 'device_id', '')::uuid;
  end if;
  return out;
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
  return jsonb_build_object(
    'id', v_squad.id, 'number', v_squad.number, 'is_practice', v_squad.is_practice,
    'turn_order', (select e.turn_order from public.events e where e.id = v_squad.event_id),
    'score_round', (select e.score_round from public.events e where e.id = v_squad.event_id),
    'shooters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sh.id, 'first_name', sh.first_name, 'last_name', sh.last_name,
        'is_minor', sh.is_minor, 'shoot_order', m.shoot_order) order by m.shoot_order)
      from public.squad_members m join public.shooters sh on sh.id = m.shooter_id
      where m.squad_id = v_squad.id), '[]'::jsonb)
  );
end;
$$;
