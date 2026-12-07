-- Turn order at each station, chosen when the event is set up.
--   one-at-a-time:     each shooter shoots the whole station, then the next shooter.
--   alternating-pairs: neighbours in the shooting order pair up (1 & 2, 3 & 4, ...) and take
--                      turns on each presentation; an odd shooter out shoots alone.
-- Scores are stored per shooter and target either way, so only the scorer's order changes.

create type public.turn_order as enum ('one-at-a-time', 'alternating-pairs');

alter table public.events
  add column turn_order public.turn_order not null default 'one-at-a-time';

grant select (turn_order) on public.events to authenticated;
grant update (turn_order) on public.events to authenticated;

-- Scorer phones also learn the turn order when they start a station.
create or replace function public.start_station_session(p_station_token text, p_device_id uuid, p_app_version text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_station public.stations;
  v_staff uuid;
begin
  select * into v_station from public.stations s where s.qr_token = p_station_token;
  if v_station.id is null then
    raise exception 'Unknown station code.' using errcode = '22023';
  end if;
  if not public.is_staff(v_station.event_id) then
    raise exception 'Join the event before scoring.' using errcode = '42501';
  end if;
  v_staff := public.my_staff_id(v_station.event_id);

  insert into public.devices (id, event_id, staff_id, station_id, app_version, last_seen)
  values (p_device_id, v_station.event_id, v_staff, v_station.id, p_app_version, now())
  on conflict (id) do update
    set staff_id = excluded.staff_id, station_id = excluded.station_id,
        app_version = excluded.app_version, last_seen = now();

  return jsonb_build_object(
    'event_id', v_station.event_id,
    'turn_order', (select e.turn_order from public.events e where e.id = v_station.event_id),
    'station', jsonb_build_object(
      'id', v_station.id, 'number', v_station.number, 'name', v_station.name,
      'target_count', v_station.target_count,
      'presentations', coalesce((
        select jsonb_agg(jsonb_build_object('ord', p.ord, 'kind', p.kind, 'target_count', p.target_count) order by p.ord)
        from public.presentations p where p.station_id = v_station.id), '[]'::jsonb)
    )
  );
end;
$$;

-- Volunteers scan their station once and keep it all day, so each squad card scan also
-- carries the event's current turn order.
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
    'shooters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sh.id, 'first_name', sh.first_name, 'last_name', sh.last_name,
        'is_minor', sh.is_minor, 'shoot_order', m.shoot_order) order by m.shoot_order)
      from public.squad_members m join public.shooters sh on sh.id = m.shooter_id
      where m.squad_id = v_squad.id), '[]'::jsonb)
  );
end;
$$;
