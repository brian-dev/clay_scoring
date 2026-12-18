-- Database tests: security rules, RPC validation, idempotency, locking, disputes.
-- Run with supabase/tests/run.sh. Any failed assertion stops the run with an error.
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.login(p_uid uuid, p_anon boolean default false) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'is_anonymous', p_anon)::text, false);
end $$;

create function tests.assert(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'ASSERTION FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

create function tests.expect_error(p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'ASSERTION FAILED: expected error matching "%" from: %', p_pattern, p_sql;
exception when others then
  if sqlerrm like 'ASSERTION FAILED%' then raise; end if;
  if sqlerrm !~* p_pattern then
    raise exception 'ASSERTION FAILED: expected error matching "%", got "%"', p_pattern, sqlerrm;
  end if;
  raise notice 'ok - rejected: %', p_pattern;
end $$;

create function tests.statuses(p_res jsonb) returns text language sql as $$
  select string_agg(e ->> 'status', ',' order by ord) from jsonb_array_elements(p_res) with ordinality as x(e, ord);
$$;

create function tests.tap(p_shooter text, p_station text, p_squad text, p_target int, p_result text,
                          p_kind text default 'official', p_supersedes uuid default null, p_reason text default null)
returns jsonb language sql volatile as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', gen_random_uuid(), 'shooter_id', p_shooter, 'station_id', p_station, 'squad_id', p_squad,
    'target_no', p_target, 'result', p_result, 'kind', p_kind,
    'device_id', 'cccccccc-0000-4000-8000-000000000001', 'device_ts', now(),
    'supersedes_id', p_supersedes, 'reason', p_reason));
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- Fixed ids from seed.sql
\set ev '''00000000-0000-4000-8000-000000000001'''
\set st1 '''00000000-0000-4000-8000-0000000005a1'''
\set st2 '''00000000-0000-4000-8000-0000000005a2'''
\set sq1 '''00000000-0000-4000-8000-0000000000a1'''
\set sqp '''00000000-0000-4000-8000-0000000000a9'''
\set ray '''00000000-0000-4000-8000-000000000101'''
\set kaden '''00000000-0000-4000-8000-000000000102'''
\set jace '''00000000-0000-4000-8000-000000000105'''

\echo '--- organizers and events'
select tests.login('aaaaaaaa-0000-4000-8000-000000000001', true);
set role authenticated;
select tests.expect_error($$select public.create_event('X', 'ABCD', '1111', '2222')$$, 'organizer account');
reset role;

-- Birdline is invite only: a signed-in account with no organization can't create events.
insert into auth.users (id, email, email_confirmed_at) values
  ('aaaaaaaa-0000-4000-8000-0000000000ad', 'organizer@example.com', now()),
  ('aaaaaaaa-0000-4000-8000-0000000000ae', 'stranger@example.com', now())
on conflict (id) do nothing;
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ae', false);
set role authenticated;
select tests.expect_error($$select public.create_event('X', 'ABCE', '1111', '2222')$$, 'invite only');
reset role;
insert into public.organizations (id, name, slug) values ('0a000000-0000-4000-8000-000000000001', 'Test Club', 'test-club');
insert into public.org_members (org_id, user_id, role, email) values
  ('0a000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000ad', 'organizer', 'organizer@example.com');

select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare v uuid;
begin
  v := public.create_event('Test Shoot', 'test01', '1111', '2222', 'Organizer');
  perform tests.assert((select org_id from public.events where id = v) = '0a000000-0000-4000-8000-000000000001', 'the event belongs to the organizer''s organization');
  perform tests.assert(public.is_admin(v), 'event creator becomes its admin');
  perform tests.assert((select team_mode from public.events where id = v) = 'squads', 'new events treat each squad as a team');
  perform public.set_team_mode(v, 'separate');  -- the tests below use separate teams
  perform tests.assert((select join_code from public.events where id = v) = 'TEST01', 'join code is upper-cased');
  -- admin can add a station; the QR token default works for API inserts
  insert into public.stations (event_id, course_id, number, name, target_count)
  select v, c.id, 1, 'Other station', 6 from public.courses c where c.event_id = v;
  perform tests.assert((select length(qr_token) from public.stations where event_id = v) >= 8, 'station gets a QR token');
end $$;
select tests.expect_error($$select public.create_event('Bad', 'BAD1', '1111', '1111')$$, 'must differ');
select tests.expect_error($$select public.create_event('Bad', 'BAD2', '12', '3456')$$, '4 to 8 digits');
select tests.expect_error(
  $$insert into public.stations (event_id, course_id, number, target_count) values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000c1', 9, 8)$$,
  'row-level security');
reset role;

\echo '--- volunteers join with the event code and PIN'
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer (anonymous sign-in)
set role authenticated;
select tests.expect_error($$select * from public.join_event('SLAYIN', '0000', 'Pat')$$, 'Invalid event code or PIN');
select tests.expect_error($$select * from public.join_event('NOPE', '1234', 'Pat')$$, 'Invalid event code or PIN');
select tests.expect_error($$select * from public.join_event('SLAYIN', '1234', '  ')$$, 'enter your name');
do $$
declare r record;
begin
  select * into r from public.join_event(' slayin ', '1234', 'Pat');
  perform tests.assert(r.role = 'scorer', 'scorer PIN gives the scorer role');
  select * into r from public.join_event('SLAYIN', '1234', 'Pat S.');
  perform tests.assert((select count(*) from public.staff where user_id = auth.uid()) = 1, 'joining twice keeps one staff row');
end $$;

\echo '--- what a scorer can and cannot see'
select tests.expect_error($$select scorer_pin_hash from public.events$$, 'permission denied');
select tests.assert((select count(*) from public.events) = 1, 'scorer sees only their own event');
select tests.assert((select count(*) from public.shooters) = 12, 'scorer can read shooter names for their event');
select tests.assert((select count(*) from public.shooter_contacts) = 0, 'scorer cannot read contact details');
select tests.expect_error(
  $$insert into public.score_events (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind, device_ts)
    values (gen_random_uuid(), '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101',
            '00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000000a1', 1, 'hit', 'official', now())$$,
  'permission denied');
select tests.expect_error($$select public.request_standings_build('00000000-0000-4000-8000-000000000001')$$, 'permission denied');

\echo '--- station session and squad lookup'
do $$
declare j jsonb;
begin
  j := public.start_station_session('station-1', 'cccccccc-0000-4000-8000-000000000001', 'test-1.0');
  perform tests.assert((j -> 'station' ->> 'target_count')::int = 8, 'station session returns target count');
  perform tests.assert(jsonb_array_length(j -> 'station' -> 'presentations') = 4, 'station session returns presentations');
  perform tests.assert(j ->> 'turn_order' = 'one-at-a-time', 'station session returns the event turn order');
  j := public.squad_by_token('squad-1');
  perform tests.assert(jsonb_array_length(j -> 'shooters') = 4, 'squad card returns the roster in order');
  perform tests.assert((j -> 'shooters' -> 0 ->> 'first_name') = 'Ray', 'first shooter in shooting order');
end $$;
select tests.expect_error($$select public.start_station_session('nope', gen_random_uuid())$$, 'Unknown station');
select tests.expect_error(
  $$select public.start_station_session((select qr_token from public.stations where name = 'Other station'), gen_random_uuid())$$,
  'Unknown station');  -- other event's station is invisible to this scorer
select tests.expect_error($$select public.squad_by_token('nope')$$, 'Unknown squad');

\echo '--- recording taps'
select tests.expect_error(
  $$select public.confirm_station('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000005a1')$$,
  'still need a score');

create temp table batch as
select tests.tap(sh::text, '00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000000a1', n,
                 case when n = 3 then 'miss' else 'hit' end) as tap
from unnest(array['00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102',
                  '00000000-0000-4000-8000-000000000103', '00000000-0000-4000-8000-000000000104']::uuid[]) as sh,
     generate_series(1, 8) as n;

do $$
declare res jsonb; taps jsonb;
begin
  select jsonb_agg(tap) into taps from batch;
  res := public.record_taps(taps);
  perform tests.assert(tests.statuses(res) = repeat('ok,', 31) || 'ok', '32 taps stored');
  res := public.record_taps(taps);
  perform tests.assert(tests.statuses(res) = repeat('duplicate,', 31) || 'duplicate', 're-sending the same batch stores nothing new');
end $$;

do $$
declare res jsonb;
begin
  res := public.record_taps(jsonb_build_array(
    tests.tap('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000000a1', 9, 'hit'),
    tests.tap('00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000000a1', 1, 'hit'),
    tests.tap('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000000a1', 1, 'hit', 'paper'),
    tests.tap('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000000a1', 1, 'hit')
  ));
  perform tests.assert(tests.statuses(res) = 'rejected,rejected,rejected,ok', 'bad taps rejected one by one, good tap kept');
  perform tests.assert(res -> 0 ->> 'reason' like '%out of range%', 'target out of range explained');
  perform tests.assert(res -> 1 ->> 'reason' like '%not in this squad%', 'wrong squad explained');
  perform tests.assert(res -> 2 ->> 'reason' like '%paper%', 'only admins enter paper scores');
end $$;

\echo '--- confirming a station locks it'
select tests.assert(
  (public.confirm_station('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000005a1') ->> 'status') = 'confirmed',
  'complete station confirms');
select tests.assert((select status::text from public.station_confirmations) = 'confirmed', 'confirmation recorded');

do $$
declare res jsonb; miss_id uuid;
begin
  select id into miss_id from public.score_events
  where shooter_id = '00000000-0000-4000-8000-000000000101' and station_id = '00000000-0000-4000-8000-0000000005a1' and target_no = 3;
  res := public.record_taps(jsonb_build_array(
    tests.tap('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000000a1', 3, 'hit', 'official', miss_id, 'I think it broke')));
  perform tests.assert(tests.statuses(res) = 'rejected', 'scorer cannot change a confirmed station');
end $$;

\echo '--- disputes'
do $$
declare d uuid;
begin
  d := public.raise_dispute('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000005a1',
                            '00000000-0000-4000-8000-000000000101', 'Squad says target 3 broke');
  perform tests.assert((select status::text from public.station_confirmations) = 'disputed', 'dispute marks the station disputed');
  perform tests.expect_error(format($f$select public.resolve_dispute(%L, 'changed', 'nah')$f$, d), 'Only a referee');
  perform set_config('tests.dispute', d::text, false);
end $$;
reset role;

select tests.login('dddddddd-0000-4000-8000-000000000001', true);  -- referee
set role authenticated;
do $$
declare r record; res jsonb; miss_id uuid; d uuid := current_setting('tests.dispute')::uuid;
begin
  select * into r from public.join_event('SLAYIN', '5678', 'Ref Jo');
  perform tests.assert(r.role = 'referee', 'referee PIN gives the referee role');

  select id into miss_id from public.score_events
  where shooter_id = '00000000-0000-4000-8000-000000000101' and station_id = '00000000-0000-4000-8000-0000000005a1' and target_no = 3;
  res := public.record_taps(jsonb_build_array(
    tests.tap('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000000a1', 3, 'hit', 'official', miss_id)));
  perform tests.assert(tests.statuses(res) = 'rejected', 'referee correction needs a reason');

  res := public.record_taps(jsonb_build_array(
    tests.tap('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-0000000000a1', 3, 'hit', 'official', miss_id, 'Visible piece')));
  perform tests.assert(tests.statuses(res) = 'ok', 'referee correction with a reason is accepted');
  perform tests.assert(
    (select result::text from public.effective_scores
     where shooter_id = '00000000-0000-4000-8000-000000000101' and station_id = '00000000-0000-4000-8000-0000000005a1' and target_no = 3) = 'hit',
    'effective score reflects the correction');
  perform tests.assert((select count(*) from public.score_events
     where shooter_id = '00000000-0000-4000-8000-000000000101' and station_id = '00000000-0000-4000-8000-0000000005a1' and target_no = 3) = 2,
    'original record is kept (append-only)');

  perform tests.expect_error(format($f$select public.resolve_dispute(%L, 'changed', '  ')$f$, d), 'give a reason');
  perform public.resolve_dispute(d, 'changed', 'Visible piece confirmed by referee');
  perform tests.assert((select status::text from public.station_confirmations) = 'resolved', 'settling the last dispute resolves the station');
  perform tests.expect_error(format($f$select public.resolve_dispute(%L, 'upheld', 'again')$f$, d), 'already settled');
end $$;

\echo '--- practice squad'
do $$
declare res jsonb;
begin
  res := public.record_taps(jsonb_build_array(
    tests.tap('00000000-0000-4000-8000-000000000111', '00000000-0000-4000-8000-0000000005a2', '00000000-0000-4000-8000-0000000000a9', 1, 'hit', 'practice')));
  perform tests.assert(tests.statuses(res) = 'ok', 'practice taps are accepted');
  perform tests.assert(
    (public.confirm_station('00000000-0000-4000-8000-0000000000a9', '00000000-0000-4000-8000-0000000005a2') ->> 'status') = 'practice',
    'practice squad confirm is a no-op');
  perform tests.assert(not exists (select 1 from public.effective_scores where squad_id = '00000000-0000-4000-8000-0000000000a9'),
    'practice taps never count');
end $$;
reset role;

\echo '--- signed-out visitors see nothing'
set role anon;
select tests.expect_error($$select * from public.shooters$$, 'permission denied');
select tests.expect_error($$select * from public.score_events$$, 'permission denied');
select tests.expect_error($$select public.record_taps('[]'::jsonb)$$, 'permission denied');
reset role;

\echo '--- standings build requests'
select tests.assert((select count(*) from public.standings_builds where event_id = :ev) = 1, 'confirm/dispute/correction requested a standings build');
select tests.assert((select last_seen > now() - interval '1 minute' from public.devices where id = 'cccccccc-0000-4000-8000-000000000001'), 'device check-in recorded');

\echo '--- registration import (admin)'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare v uuid; res jsonb;
begin
  select id into v from public.events where join_code = 'TEST01';
  insert into public.divisions (event_id, name, sort_order) values (v, 'Adult Male', 1), (v, 'Junior Female', 2);

  res := public.import_registrations(v, '[
    {"first_name": "", "last_name": "Nobody"},
    {"first_name": "Al", "division": "Senior"},
    {"first_name": "Bo", "squad": "two"},
    {"first_name": "Cy", "squad": "1", "shoot_order": "1"},
    {"first_name": "Di", "squad": "1", "shoot_order": "1"}
  ]'::jsonb);
  perform tests.assert((res ->> 'ok')::boolean = false, 'invalid import is refused');
  perform tests.assert(jsonb_array_length(res -> 'errors') = 4, 'every problem is reported with its row');
  perform tests.assert((select count(*) from public.shooters where event_id = v) = 0, 'nothing is saved when any row is invalid');

  res := public.import_registrations(v, '[
    {"first_name": "Ray", "last_name": "Delgado", "division": "adult male", "team": "Sponsor Team A", "squad": "1", "shoot_order": "2", "email": "ray@example.com"},
    {"first_name": "Emma", "last_name": "Ruiz", "is_minor": true, "division": "Junior Female", "team": "Sponsor Team A", "squad": "1"},
    {"first_name": "Gus", "last_name": "Holloway", "division": "Adult Male", "squad": "2"},
    {"first_name": "Walk", "last_name": "Up"}
  ]'::jsonb);
  perform tests.assert((res ->> 'ok')::boolean, 'valid import succeeds');
  perform tests.assert((res ->> 'shooters')::int = 4 and (res ->> 'teams_created')::int = 1 and (res ->> 'squads_created')::int = 2,
    'import creates shooters, missing teams and squads');
  perform tests.assert((select m.shoot_order from public.squad_members m join public.shooters s on s.id = m.shooter_id where s.first_name = 'Ray') = 2,
    'requested shooting order is kept');
  perform tests.assert((select m.shoot_order from public.squad_members m join public.shooters s on s.id = m.shooter_id where s.first_name = 'Emma') = 3,
    'missing shooting order goes to the end of the squad');
  perform tests.assert((select is_minor from public.shooters where first_name = 'Emma' and event_id = v), 'minor flag imported');
  perform tests.assert((select count(*) from public.shooter_contacts where event_id = v) = 1, 'contact details stored separately');
  perform tests.assert(not exists (select 1 from public.squad_members m join public.shooters s on s.id = m.shooter_id where s.first_name = 'Walk'),
    'shooters without a squad are imported unsquadded');

  perform public.set_event_pins(v, '4321', '8765');
  perform tests.expect_error(format($f$select public.set_event_pins(%L, '1111', '1111')$f$, v), 'must differ');
end $$;
reset role;

\echo '--- managing shooters and squads'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare v uuid; res jsonb;
begin
  v := public.create_event('Roster Shoot', 'roster1', '5151', '6262', 'Organizer');
  perform public.set_team_mode(v, 'separate');
  res := public.import_registrations(v, '[
    {"first_name": "Ray", "last_name": "Delgado", "squad": "1", "shoot_order": "2"},
    {"first_name": "Emma", "last_name": "Ruiz", "is_minor": true, "squad": "1"},
    {"first_name": "Gus", "last_name": "Holloway", "squad": "2"},
    {"first_name": "Walk", "last_name": "Up"}
  ]'::jsonb);
  perform tests.assert((res ->> 'shooters')::int = 4, 'roster test event imported');
end $$;
reset role;
-- A station and one score for Ray (squad 1), so the "has scores" rules can be checked.
do $$
declare v uuid := (select id from public.events where join_code = 'ROSTER1'); st uuid;
begin
  insert into public.stations (event_id, course_id, number, name, target_count)
  values (v, (select id from public.courses where event_id = v order by sort_order limit 1), 90, 'Roster test', 2)
  returning id into st;
  insert into public.score_events (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind, device_ts)
  select gen_random_uuid(), v, s.id, st, m.squad_id, 1, 'hit', 'official', now()
  from public.shooters s join public.squad_members m on m.shooter_id = s.id where s.event_id = v and s.first_name = 'Ray';
end $$;

select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare
  v uuid := (select id from public.events where join_code = 'ROSTER1');
  sq1 uuid := (select id from public.squads where event_id = v and number = 1);
  sq2 uuid := (select id from public.squads where event_id = v and number = 2);
  ray uuid := (select id from public.shooters where event_id = v and first_name = 'Ray');
  emma uuid := (select id from public.shooters where event_id = v and first_name = 'Emma');
  gus uuid := (select id from public.shooters where event_id = v and first_name = 'Gus');
  walk uuid := (select id from public.shooters where event_id = v and first_name = 'Walk');
  nu uuid; n int; res jsonb; flags jsonb;
begin
  perform tests.assert((select squad_size from public.events where id = v) = 4, 'squads default to 4 shooters');

  -- Add and edit shooters (a new team is created on the fly; contacts stay separate).
  nu := public.save_shooter(v, null, '{"first_name": " Lia ", "last_name": "Moreno", "is_minor": true, "team": "Karnes City", "email": "lia@example.com"}');
  perform tests.assert((select first_name = 'Lia' and is_minor and team_id is not null from public.shooters where id = nu), 'a new shooter is added with a new team');
  perform tests.assert(public.shooter_contact(nu) ->> 'email' = 'lia@example.com', 'contact details are kept for organizers');
  perform public.save_shooter(v, nu, '{"first_name": "Lia", "last_name": "Moreno-Diaz", "is_minor": true}');
  perform tests.assert((select last_name = 'Moreno-Diaz' and team_id is null from public.shooters where id = nu), 'a shooter can be edited');
  perform tests.assert(not exists (select 1 from public.shooter_contacts where shooter_id = nu), 'clearing email and phone removes the contact row');
  perform tests.expect_error(format($f$select public.save_shooter(%L, null, '{"first_name": " "}')$f$, v), 'First name is missing');

  -- Place, reorder and move.
  perform public.place_shooter(walk, sq2, 1);
  perform tests.assert((select array_agg(s.first_name order by m.shoot_order) from public.squad_members m join public.shooters s on s.id = m.shooter_id where m.squad_id = sq2) = '{Walk,Gus}',
    'a shooter can be put in a squad at a position');
  perform public.place_shooter(nu, sq2, null);
  perform public.set_squad_order(sq2, array[gus, nu, walk]);
  perform tests.assert((select array_agg(m.shoot_order order by m.shoot_order) from public.squad_members m where m.squad_id = sq2) = '{1,2,3}'
    and (select m.shoot_order from public.squad_members m where m.shooter_id = walk) = 3, 'a squad can be reordered');
  perform tests.expect_error(format($f$select public.set_squad_order(%L, array[%L]::uuid[])$f$, sq2, gus), 'squad changed');
  perform public.place_shooter(emma, sq2, 1);
  perform tests.assert((select m.squad_id = sq2 and m.shoot_order = 1 from public.squad_members m where m.shooter_id = emma)
    and (select array_agg(m.shoot_order order by m.shoot_order) from public.squad_members m where m.squad_id = sq1) = '{1}',
    'a shooter with no scores can move squads; the old squad closes up');
  perform tests.expect_error(format($f$select public.place_shooter(%L, %L, null)$f$, ray, sq2), 'already has scores in squad 1');
  perform tests.expect_error(format($f$select public.place_shooter(%L, null, null)$f$, ray), 'already has scores');
  perform public.place_shooter(ray, sq1, 1);  -- same squad: fine

  -- Squads: add, renumber, delete.
  n := public.add_squad(v, null);
  perform tests.assert(n = 3, 'a new squad takes the next number');
  perform tests.expect_error(format($f$select public.add_squad(%L, 2)$f$, v), 'already a squad 2');
  perform public.renumber_squad((select id from public.squads where event_id = v and number = 3), 7);
  perform tests.expect_error(format($f$select public.renumber_squad(%L, 1)$f$, sq2), 'already a squad 1');
  perform public.place_shooter(walk, (select id from public.squads where event_id = v and number = 7), null);
  perform tests.assert(public.delete_squad((select id from public.squads where event_id = v and number = 7)) = 1, 'an unscored squad can be deleted');
  perform tests.assert(not exists (select 1 from public.squad_members where shooter_id = walk), 'its shooters become unsquadded');
  perform tests.expect_error(format($f$select public.delete_squad(%L)$f$, sq1), 'Squad 1 already has scores');

  flags := public.roster_score_flags(v);
  perform tests.assert(flags -> 'shooters' ? ray::text and flags -> 'squads' ? sq1::text and not (flags -> 'shooters' ? gus::text), 'score flags list who has scores');

  -- Withdraw, reinstate, delete, check in.
  perform tests.expect_error(format($f$select public.delete_shooter(%L)$f$, ray), 'Withdraw them instead');
  perform public.set_shooter_withdrawn(ray, true);
  perform tests.assert((select withdrawn_at is not null from public.shooters where id = ray), 'a shooter can be withdrawn');
  perform public.set_shooter_withdrawn(ray, false);
  perform tests.assert((select withdrawn_at is null from public.shooters where id = ray), 'and reinstated');
  perform public.delete_shooter(walk);
  perform tests.assert(not exists (select 1 from public.shooters where id = walk), 'a shooter with no scores can be deleted');
  perform public.set_checked_in(gus, true);
  perform tests.assert((select checked_in_at is not null from public.shooters where id = gus), 'check-in is recorded');

  -- Auto-squad plan.
  res := public.apply_squad_plan(v, jsonb_build_array(jsonb_build_object('shooter_id', public.save_shooter(v, null, '{"first_name": "Zed"}'), 'squad_number', 4)));
  perform tests.assert((res ->> 'placed')::int = 1 and (res ->> 'squads_created')::int = 1, 'an auto-squad plan places shooters and creates squads');
  perform tests.expect_error(format($f$select public.apply_squad_plan(%L, %L)$f$, v, jsonb_build_array(jsonb_build_object('shooter_id', gus, 'squad_number', 5))), 'already in a squad');

  -- Reprint reminders.
  perform public.mark_cards_printed(v);
  perform tests.assert(not exists (select 1 from public.squads where event_id = v and changed_at > (select cards_printed_at from public.events where id = v)), 'nothing to reprint right after printing');
  perform public.save_shooter(v, gus, '{"first_name": "Gus", "last_name": "Holloway Jr"}');
  perform tests.assert((select changed_at > (select cards_printed_at from public.events where id = v) from public.squads where id = sq2), 'renaming a shooter flags their squad card for reprinting');

  -- Re-import adds only what's new.
  res := public.import_registrations(v, '[
    {"first_name": "Ray", "last_name": "Delgado"},
    {"first_name": "EMMA", "last_name": " ruiz "},
    {"first_name": "Ray", "last_name": "Delgado", "registration_ref": "R-9"},
    {"first_name": "Nia", "last_name": "Park", "squad": "2"}
  ]'::jsonb);
  perform tests.assert((res ->> 'shooters')::int = 2 and (res ->> 'skipped')::int = 2, 're-import skips shooters already registered and adds new ones');
  res := public.import_registrations(v, '[{"first_name": "Someone", "last_name": "Else", "registration_ref": "R-9"}]'::jsonb);
  perform tests.assert((res ->> 'skipped')::int = 1, 'a matching registration ID counts as already registered');
end $$;
reset role;

-- Withdrawn shooters can't be scored and aren't on the scorer's squad card.
update public.shooters set withdrawn_at = now() where first_name = 'Gus' and event_id = (select id from public.events where join_code = 'ROSTER1');
select tests.expect_error($$insert into public.score_events (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind, device_ts)
  select gen_random_uuid(), s.event_id, s.id, (select id from public.stations where event_id = s.event_id and number = 90), m.squad_id, 1, 'hit', 'official', now()
  from public.shooters s join public.squad_members m on m.shooter_id = s.id where s.first_name = 'Gus' and s.event_id = (select id from public.events where join_code = 'ROSTER1')$$,
  'withdrawn');
update public.shooters set withdrawn_at = null where first_name = 'Gus';

select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
select tests.expect_error($$select public.save_shooter((select id from public.events where join_code = 'ROSTER1'), null, '{"first_name": "X"}')$$, 'Only the people who run this event');
select tests.expect_error($$select public.add_squad('00000000-0000-4000-8000-000000000001', null)$$, 'Only the people who run this event');
reset role;

\echo '--- each squad is a team'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare
  v uuid; res jsonb; sq7 uuid; sqa uuid; n int; mover uuid; gen_name text;
  team_of text;
begin
  v := public.create_event('Team Shoot', 'teams1', '7171', '8282', 'Organizer');
  perform tests.assert((select team_mode from public.events where id = v) = 'squads', 'a new event treats each squad as a team');

  res := public.import_registrations(v, '[
    {"first_name": "A", "last_name": "One", "team": "Bad Squad", "squad": "9"},
    {"first_name": "B", "last_name": "Two", "team": "Other Team", "squad": "9"}
  ]'::jsonb);
  perform tests.assert((res ->> 'ok')::boolean = false and res -> 'errors' -> 0 ->> 'message' like 'Squad 9 is listed with two teams%', 'one squad number can''t hold two teams');

  res := public.import_registrations(v, '[
    {"first_name": "Al", "last_name": "Ag", "team": "Karnes County Ag"},
    {"first_name": "Bo", "last_name": "Ag", "team": "karnes county ag"},
    {"first_name": "Cy", "last_name": "Ag", "team": "Karnes County Ag"},
    {"first_name": "Di", "last_name": "Ag", "team": "Karnes County Ag"},
    {"first_name": "Ed", "last_name": "Ag", "team": "Karnes County Ag"},
    {"first_name": "Fy", "last_name": "Ag", "team": "Karnes County Ag"},
    {"first_name": "Gil", "last_name": "Bank", "team": "First Bank", "squad": "5"},
    {"first_name": "Hal", "last_name": "Bank", "team": "First Bank"},
    {"first_name": "Ivy", "last_name": "Solo", "squad": "7"},
    {"first_name": "Jo", "last_name": "Walkup"}
  ]'::jsonb);
  perform tests.assert((res ->> 'ok')::boolean, 'team import succeeds');
  sqa := (select q.id from public.squads q join public.teams t on t.id = q.team_id where q.event_id = v and t.name = 'Karnes County Ag');
  perform tests.assert((select count(*) from public.squad_members where squad_id = sqa) = 6, 'everyone on a team shoots in one squad (team names match ignoring case)');
  perform tests.assert(res -> 'oversized' @> '[{"team": "Karnes County Ag", "count": 6}]', 'a team bigger than the squad size is imported and flagged');
  perform tests.assert((select number from public.squads q join public.teams t on t.id = q.team_id where t.name = 'First Bank' and q.event_id = v) = 5,
    'a team keeps the squad number it registered with');
  sq7 := (select id from public.squads where event_id = v and number = 7);
  perform tests.assert((select t.name from public.squads q join public.teams t on t.id = q.team_id where q.id = sq7) not like 'Squad %',
    'a squad with no team name gets a generated name');
  perform tests.assert((select team_id from public.shooters where first_name = 'Ivy' and event_id = v) = (select team_id from public.squads where id = sq7),
    'shooters are on their squad''s team');
  perform tests.assert((select team_id is null from public.shooters where first_name = 'Jo' and event_id = v), 'no squad, no team');

  -- The team follows the squad.
  mover := (select id from public.shooters where first_name = 'Fy' and event_id = v);
  perform public.place_shooter(mover, sq7, null);
  perform tests.assert((select team_id from public.shooters where id = mover) = (select team_id from public.squads where id = sq7), 'moving a shooter moves them to that squad''s team');
  perform public.save_shooter(v, mover, '{"first_name": "Fy", "last_name": "Ag", "team": "Something Else"}');
  perform tests.assert((select team_id from public.shooters where id = mover) = (select team_id from public.squads where id = sq7), 'editing a shooter can''t pull them off their squad''s team');

  n := public.add_squad(v, null);
  perform tests.assert((select t.name from public.squads q join public.teams t on t.id = q.team_id where q.event_id = v and q.number = n) not like 'Squad %',
    'each new squad gets a generated name');
  perform tests.assert((select count(distinct t.name) = count(*) from public.squads q join public.teams t on t.id = q.team_id where q.event_id = v), 'generated names are never reused in an event');
  gen_name := (select t.name from public.squads q join public.teams t on t.id = q.team_id where q.event_id = v and q.number = n);
  perform public.rename_squad_team(sq7, '  Fast  Breakers ');
  perform tests.assert((select t.name from public.squads q join public.teams t on t.id = q.team_id where q.id = sq7) = 'Fast Breakers', 'a squad''s team can be renamed');
  perform tests.expect_error(format($f$select public.rename_squad_team(%L, 'first bank')$f$, sq7), 'Another team is already called');

  -- Deleting a squad takes its generated team with it; its shooters lose the team.
  perform public.place_shooter((select id from public.shooters where first_name = 'Jo' and event_id = v), (select id from public.squads where event_id = v and number = n), null);
  perform public.delete_squad((select id from public.squads where event_id = v and number = n));
  perform tests.assert(not exists (select 1 from public.teams where event_id = v and name = gen_name), 'a deleted squad''s generated team is removed');
  perform tests.assert((select team_id is null from public.shooters where first_name = 'Jo' and event_id = v), 'and its shooters are back to no team');

  -- Auto-squad plans create squads with generated teams.
  res := public.apply_squad_plan(v, jsonb_build_array(jsonb_build_object('shooter_id', (select id from public.shooters where first_name = 'Jo' and event_id = v), 'squad_number', 12)));
  perform tests.assert((select t.name from public.squads q join public.teams t on t.id = q.team_id where q.event_id = v and q.number = 12) not like 'Squad %', 'auto-squad squads get generated teams');

  -- Switching modes before scoring: separate keeps the teams; back to squads names each squad after its main team.
  perform public.set_team_mode(v, 'separate');
  perform tests.assert(not exists (select 1 from public.squads where event_id = v and team_id is not null), 'separate: squads have no team of their own');
  perform tests.assert((select t.name from public.shooters s join public.teams t on t.id = s.team_id where s.first_name = 'Ivy' and s.event_id = v) = 'Fast Breakers',
    'separate: shooters keep the team they had');
  update public.shooters set team_id = (select id from public.teams where event_id = v and name = 'First Bank') where first_name = 'Ivy' and event_id = v;
  perform public.set_team_mode(v, 'squads');
  perform tests.assert((select t.name from public.squads q join public.teams t on t.id = q.team_id where q.id = sqa) = 'Karnes County Ag', 'back to squads: a squad takes its shooters'' team');
  perform tests.assert((select t.name from public.squads q join public.teams t on t.id = q.team_id where q.id = sq7) = 'Fast Breakers', 'the team most of its shooters are on');
  perform public.set_team_mode(v, 'none');
  perform tests.assert((select team_mode from public.events where id = v) = 'none', 'team scoring can be turned off');
end $$;
reset role;

-- Once anyone has a score, how teams work is fixed.
do $$
declare v uuid := (select id from public.events where join_code = 'TEAMS1'); st uuid;
begin
  insert into public.stations (event_id, course_id, number, name, target_count)
  values (v, (select id from public.courses where event_id = v order by sort_order limit 1), 1, 'Team test', 2) returning id into st;
  insert into public.score_events (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind, device_ts)
  select gen_random_uuid(), v, m.shooter_id, st, m.squad_id, 1, 'hit', 'official', now()
  from public.squad_members m join public.squads q on q.id = m.squad_id where q.event_id = v limit 1;
end $$;
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
select tests.expect_error($$select public.set_team_mode((select id from public.events where join_code = 'TEAMS1'), 'squads')$$, 'Scoring has started');
reset role;
select tests.assert((select team_mode from public.events e where e.kind = 'practice' limit 1) is distinct from 'squads', 'practices never use squad teams');

select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
select tests.expect_error($$select public.import_registrations('00000000-0000-4000-8000-000000000001', '[{"first_name":"X"}]')$$, 'Only an event admin');
select tests.expect_error($$select public.set_event_pins('00000000-0000-4000-8000-000000000001', '1111', '2222')$$, 'Only an event admin');
select tests.assert(public.open_disputes('00000000-0000-4000-8000-000000000001') is null, 'scorers cannot list the dispute queue');
select tests.expect_error($$select public.shooter_station_scores('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a1')$$, 'Only a referee');
do $$ begin perform public.raise_dispute('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000005a1', '00000000-0000-4000-8000-000000000102', 'Second look please'); end $$;
reset role;

\echo '--- turn order is an event setting'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare v uuid; tok text; j jsonb;
begin
  select id into v from public.events where join_code = 'TEST01';
  select qr_token into tok from public.stations where event_id = v limit 1;
  perform tests.assert((select turn_order from public.events where id = v) = 'one-at-a-time', 'new events score one shooter at a time');
  update public.events set turn_order = 'alternating-pairs' where id = v;
  j := public.start_station_session(tok, gen_random_uuid());
  perform tests.assert(j ->> 'turn_order' = 'alternating-pairs', 'admin switches the event to alternating pairs and scorers get it');
  insert into public.squads (event_id, number) values (v, 7);
  j := public.squad_by_token((select qr_token from public.squads where event_id = v and number = 7));
  perform tests.assert(j ->> 'turn_order' = 'alternating-pairs', 'each squad card scan carries the current turn order');
end $$;
select tests.expect_error($$update public.events set turn_order = 'in-threes' where join_code = 'TEST01'$$, 'invalid input value');
reset role;

select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
update public.events set turn_order = 'alternating-pairs' where id = '00000000-0000-4000-8000-000000000001';
select tests.assert(
  (select turn_order from public.events where id = '00000000-0000-4000-8000-000000000001') = 'one-at-a-time',
  'scorers cannot change the turn order');
reset role;

\echo '--- referee views'
select tests.login('dddddddd-0000-4000-8000-000000000001', true);  -- referee on SLAYIN
set role authenticated;
do $$
declare q jsonb; sc jsonb;
begin
  q := public.open_disputes('00000000-0000-4000-8000-000000000001');
  perform tests.assert(jsonb_array_length(q) = 1, 'referee sees the open dispute');
  perform tests.assert(q -> 0 ->> 'first_name' = 'Kaden' and (q -> 0 ->> 'station_number')::int = 1, 'dispute shows shooter and station');
  sc := public.shooter_station_scores('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-0000000005a1');
  perform tests.assert(jsonb_array_length(sc) = 8, 'referee sees all 8 effective scores');
  perform tests.assert(sc -> 2 ->> 'result' = 'hit', 'shows the corrected result for target 3');
end $$;
reset role;

\echo '--- clearing a shoot''s scores'
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
select tests.expect_error($$select public.clear_event_scores('00000000-0000-4000-8000-000000000001', 'SLAYIN')$$, 'Only an event admin');
reset role;

select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);  -- organizer of TEST01
set role authenticated;
do $$
declare
  v uuid; st text; sq text; ray text; emma text; res jsonb; j jsonb;
begin
  select id into v from public.events where join_code = 'TEST01';
  select id::text into st from public.stations where event_id = v limit 1;
  select s.id::text into ray from public.shooters s where s.event_id = v and s.first_name = 'Ray';
  select s.id::text into emma from public.shooters s where s.event_id = v and s.first_name = 'Emma';
  select m.squad_id::text into sq from public.squad_members m where m.shooter_id = ray::uuid;

  -- a practice run: taps (one stamped with round 1), and a dispute
  res := public.record_taps(jsonb_build_array(
    tests.tap(ray, st, sq, 1, 'hit') || '{"round": 1}', tests.tap(ray, st, sq, 2, 'miss'), tests.tap(emma, st, sq, 1, 'hit')));
  perform tests.assert(tests.statuses(res) = 'ok,ok,ok', 'practice taps recorded');
  perform public.raise_dispute(sq::uuid, st::uuid, emma::uuid, 'practice');
  perform tests.assert((select count(*) from public.disputes where event_id = v) = 1, 'practice dispute recorded');

  perform tests.expect_error(format($f$select public.clear_event_scores(%L, 'WRONG')$f$, v), 'Type the event code');
  perform tests.assert((select count(*) from public.score_events where event_id = v) = 3, 'nothing cleared without the event code');

  update public.events set status = 'locked' where id = v;
  perform tests.expect_error(format($f$select public.clear_event_scores(%L, 'TEST01')$f$, v), 'Results are locked');
  update public.events set status = 'live' where id = v;

  res := public.clear_event_scores(v, ' test01 ');
  perform tests.assert((res ->> 'scores')::int = 3 and (res ->> 'disputes')::int = 1 and (res ->> 'round')::int = 2,
    'clear reports what it removed and the new round');
  perform tests.assert(not exists (select 1 from public.score_events where event_id = v), 'score records cleared');
  perform tests.assert(not exists (select 1 from public.disputes where event_id = v), 'disputes cleared');
  perform tests.assert(not exists (select 1 from public.station_confirmations where event_id = v), 'confirmations cleared');
  perform tests.assert((select count(*) from public.shooters where event_id = v) = 4 and exists (select 1 from public.squads where event_id = v)
    and exists (select 1 from public.stations where event_id = v), 'event setup and registrations are kept');
  perform tests.assert(exists (select 1 from public.standings_builds where event_id = v and requested_at > now() - interval '1 minute'),
    'standings are rebuilt after clearing');

  -- a phone that was offline during the practice run sends its old taps later
  res := public.record_taps(jsonb_build_array(
    tests.tap(ray, st, sq, 3, 'hit') || '{"round": 1}', tests.tap(ray, st, sq, 3, 'hit') || '{"round": 2}', tests.tap(ray, st, sq, 4, 'hit')));
  perform tests.assert(tests.statuses(res) = 'rejected,ok,ok', 'taps from before the clear are turned away; new ones count');
  perform tests.assert(res -> 0 ->> 'reason' like '%cleared by the organizer%', 'the phone is told why');

  j := public.squad_by_token((select qr_token from public.squads where id = sq::uuid));
  perform tests.assert((j ->> 'score_round')::int = 2, 'squad card scan gives phones the current round');
end $$;
reset role;
select tests.assert(exists (select 1 from public.score_events where event_id = '00000000-0000-4000-8000-000000000001'),
  'clearing one event leaves other events'' scores alone');

\echo '--- event branding'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare v uuid;
begin
  select id into v from public.events where join_code = 'TEST01';
  perform tests.assert((select branding from public.events where id = v) = '{}'::jsonb, 'new events start with no branding (Birdline look)');
  update public.events set branding = '{"theme": "frontier", "title": "Slayin'' Clays", "mark": "sabers"}' where id = v;
  perform tests.assert((select branding ->> 'theme' from public.events where id = v) = 'frontier', 'admins set the event''s theme');
  perform tests.assert(exists (select 1 from public.standings_builds where event_id = v), 'a new look asks for fresh standings files');
end $$;
select tests.expect_error($$update public.events set branding = '["frontier"]' where join_code = 'TEST01'$$, 'events_branding_shape');
select tests.expect_error($$update public.events set branding = jsonb_build_object('title', repeat('x', 9000)) where join_code = 'TEST01'$$, 'events_branding_shape');
select tests.assert(not public.is_branding_folder_admin('not-a-uuid/logo.png'), 'logo paths must start with an event id');
reset role;

select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
select tests.assert((select branding from public.events where id = '00000000-0000-4000-8000-000000000001') is not null, 'scorers can read their event''s look');
update public.events set branding = '{"theme": "varsity"}' where id = '00000000-0000-4000-8000-000000000001';
select tests.assert((select branding from public.events where id = '00000000-0000-4000-8000-000000000001') = '{}'::jsonb, 'scorers cannot change the look');
select tests.assert(not public.is_branding_folder_admin('00000000-0000-4000-8000-000000000001/logo.png'), 'scorers cannot upload logos');
reset role;

\echo '--- public event addresses'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
update public.events set public_slug = 'test-shoot-2027' where join_code = 'TEST01';
select tests.expect_error($$update public.events set public_slug = 'Bad Slug!' where join_code = 'TEST01'$$, 'events_public_slug_shape');
reset role;
select id as test01_id from public.events where join_code = 'TEST01' \gset
set role anon;
select tests.assert(public.event_by_slug('Test-Shoot-2027 ') = :'test01_id', 'anyone can look up an event by its public address');
select tests.assert(public.event_by_slug('no-such-shoot') is null, 'unknown addresses find nothing');
reset role;
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
update public.events set public_slug = 'hijack' where id = '00000000-0000-4000-8000-000000000001';
select tests.assert((select public_slug from public.events where id = '00000000-0000-4000-8000-000000000001') is null, 'scorers cannot set the public address');
reset role;

\echo '--- events with several games'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare v uuid; g uuid; j jsonb; tok text; first_num int;
begin
  select id into v from public.events where join_code = 'TEST01';
  select coalesce(max(number), 0) + 1 into first_num from public.stations where event_id = v;
  g := public.add_event_game(v, 'Trap', 'trap_singles', '{"turn_order": "squad-rotation", "stations": [
    {"name": "Rotation 1", "presentations": [{"ord": 1, "kind": "single", "target_count": 1}, {"ord": 2, "kind": "single", "target_count": 1}],
     "targets": [{"label": "Shot 1"}, {"label": "Shot 2"}]},
    {"name": "Rotation 2", "presentations": [{"ord": 1, "kind": "single", "target_count": 1}, {"ord": 2, "kind": "single", "target_count": 1}],
     "targets": [{"label": "Shot 1"}, {"label": "Shot 2"}]}]}');
  perform tests.assert((select count(*) from public.stations where course_id = g) = 2, 'a game is added with its stations');
  perform tests.assert((select min(number) from public.stations where course_id = g) = first_num, 'its stations continue the event''s numbering');
  select qr_token into tok from public.stations where course_id = g order by number limit 1;
  j := public.start_station_session(tok, gen_random_uuid());
  perform tests.assert(j ->> 'turn_order' = 'squad-rotation', 'trap stations rotate the whole squad');
  perform tests.assert(j -> 'game' ->> 'name' = 'Trap', 'scorers see which game the station belongs to');
  perform tests.assert(j -> 'station' -> 'targets' -> 0 ->> 'label' = 'Shot 1', 'and what each target is');
  perform public.rename_event_game(g, 'Trap · Field 2');
  perform tests.assert((select name from public.courses where id = g) = 'Trap · Field 2', 'games can be renamed');
  perform public.delete_event_game(g);
  perform tests.assert(not exists (select 1 from public.courses where id = g), 'a game without scores can be removed');
end $$;
select tests.expect_error($$select public.add_event_game((select id from public.events where join_code = 'TEST01'), 'Empty', 'skeet', '{"stations": []}')$$, 'at least one station');
reset role;
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
select tests.expect_error($$select public.add_event_game('00000000-0000-4000-8000-000000000001', 'Trap', 'trap_singles', '{"stations": [{"name": "x", "presentations": [{"ord": 1, "kind": "single", "target_count": 1}]}]}')$$, 'Only the event''s organizers');
reset role;

\echo '--- standings function secret'
select tests.assert(length((select value from private.settings where key = 'standings_function_secret')) = 64,
  'the database generates its own standings secret');
select tests.assert(public.check_standings_secret((select value from private.settings where key = 'standings_function_secret')),
  'the right secret is accepted');
select tests.assert(not public.check_standings_secret('guess') and not public.check_standings_secret(''),
  'wrong or empty secrets are refused');
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);
set role authenticated;
select tests.expect_error($$select public.check_standings_secret('x')$$, 'permission denied');
reset role;


\echo '--- archive and Trash (events)'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);  -- organizer of TEST01
set role authenticated;
update public.events set public_slug = 'test-shoot-2027', status = 'live' where join_code = 'TEST01';
select public.archive_event((select id from public.events where join_code = 'TEST01'));
select tests.assert((select status from public.events where join_code = 'TEST01') = 'locked', 'archiving a live event locks it');
reset role;
set role anon;
select tests.assert(public.event_by_slug('test-shoot-2027') is not null, 'an archived event''s public address still works');
reset role;
update public.events set scorer_pin_hash = extensions.crypt('4321', extensions.gen_salt('bf')) where join_code = 'TEST01';
select tests.login('bbbbbbbb-0000-4000-8000-0000000000f1', true);
set role authenticated;
select tests.expect_error($$select * from public.join_event('TEST01', '4321', 'Late volunteer')$$, 'archived');
reset role;
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
select tests.expect_error($$update public.events set status = 'live' where join_code = 'TEST01'$$, 'Restore it from the archive');
select public.unarchive_event((select id from public.events where join_code = 'TEST01'));
select public.trash_event((select id from public.events where join_code = 'TEST01'));
reset role;
set role anon;
select tests.assert(public.event_by_slug('test-shoot-2027') is null, 'an event in Trash has no public address');
reset role;
select tests.expect_error($$update public.events set public_slug = 'test-shoot-2027' where join_code = 'SLAYIN'$$, 'duplicate key|unique');
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
select public.restore_event((select id from public.events where join_code = 'TEST01'));
reset role;
set role anon;
select tests.assert(public.event_by_slug('test-shoot-2027') is not null, 'restoring it brings the address back');
reset role;
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN, not TEST01
set role authenticated;
select tests.expect_error($$select public.trash_event((select id from public.events where join_code = 'TEST01'))$$, 'Only the people who run this event');
reset role;

\echo 'ALL DATABASE TESTS PASSED'
