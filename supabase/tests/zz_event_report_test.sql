-- The shoot report: who can read it, what's in it, and when the event was locked.
-- Runs last (reuses tests.* helpers and the events from zz_line_rounds_test.sql).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email, email_confirmed_at) values
  ('7c000000-0000-4000-8000-0000000000a1', 'org@report.test', now()), ('7c000000-0000-4000-8000-0000000000b1', 'coach@report.test', now()),
  ('7c000000-0000-4000-8000-0000000000d1', 'org@other.test', now());
insert into auth.users (id, is_anonymous) values ('7c000000-0000-4000-8000-0000000000c1', true);
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
insert into public.organizations (id, name, slug) values
  ('7a000000-0000-4000-8000-000000000001', 'Report Club', 'report-club'), ('7a000000-0000-4000-8000-000000000002', 'Other Club', 'other-club');
insert into public.org_members (org_id, user_id, role, email) values
  ('7a000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-0000000000a1', 'organizer', 'org@report.test'),
  ('7a000000-0000-4000-8000-000000000001', '7c000000-0000-4000-8000-0000000000b1', 'coach', 'coach@report.test'),
  ('7a000000-0000-4000-8000-000000000002', '7c000000-0000-4000-8000-0000000000d1', 'organizer', 'org@other.test');
create temp table r (k text primary key, v text);
grant all on r to authenticated, anon;
create function tests.r(p text) returns uuid language sql as $$ select v::uuid from r where k = p $$;

select tests.login('7c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into r values ('old', public.create_event('Spring Shoot', 'REPO26', '1111', '2222')::text);
insert into r values ('ev', public.create_event('Fall Shoot', 'REPO27', '1111', '2222')::text);
insert into r values ('gone', public.create_event('Deleted Shoot', 'REPO25', '1111', '2222')::text);
update public.events set event_date = '2026-04-01' where id = tests.r('old');
update public.events set event_date = '2026-03-01' where id = tests.r('gone');
update public.events set event_date = '2026-10-01' where id = tests.r('ev');
reset role;

insert into r select 'course', id::text from public.courses where event_id = tests.r('ev') limit 1;
with s as (insert into public.stations (event_id, course_id, number, name, target_count) values (tests.r('ev'), tests.r('course'), 1, 'Rabbit', 2) returning id) insert into r select 'st', id::text from s;
insert into public.presentations (station_id, ord, kind, target_count) values (tests.r('st'), 1, 'true_pair', 2);
with s as (insert into public.shooters (event_id, first_name, last_name, is_minor) values (tests.r('ev'), 'Ann', 'Lee', true) returning id) insert into r select 'sh', id::text from s;
insert into public.shooter_contacts (shooter_id, event_id, email, phone) values (tests.r('sh'), tests.r('ev'), 'ann@private.test', '555-0100');
with s as (insert into public.squads (event_id, number) values (tests.r('ev'), 1) returning id) insert into r select 'sq', id::text from s;
insert into public.squad_members (squad_id, shooter_id, shoot_order) values (tests.r('sq'), tests.r('sh'), 1);
insert into public.score_events (id, event_id, shooter_id, station_id, squad_id, target_no, result, kind, device_ts, supersedes_id, reason) values
  ('7e000000-0000-4000-8000-000000000001', tests.r('ev'), tests.r('sh'), tests.r('st'), tests.r('sq'), 1, 'miss', 'official', now() - interval '5 minutes', null, null),
  ('7e000000-0000-4000-8000-000000000002', tests.r('ev'), tests.r('sh'), tests.r('st'), tests.r('sq'), 1, 'hit', 'official', now() - interval '1 minute', '7e000000-0000-4000-8000-000000000001', 'Visible piece'),
  ('7e000000-0000-4000-8000-000000000003', tests.r('ev'), tests.r('sh'), tests.r('st'), tests.r('sq'), 2, 'hit', 'official', now() + interval '3 hours', null, null),
  ('7e000000-0000-4000-8000-000000000004', tests.r('ev'), tests.r('sh'), tests.r('st'), tests.r('sq'), 2, 'miss', 'practice', now(), null, null);

\echo '--- when an event was locked'
select tests.login('7c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into r values ('side', public.save_side_game(tests.r('ev'), null, '{"name":"Flurry","kind":"count"}')::text), ('side2', public.save_side_game(tests.r('old'), null, '{"name":"Chips","kind":"elimination"}')::text);
select public.record_side_payment(tests.r('side'), null, 12.50, 'cash') is not null;
select public.record_side_payment(tests.r('side2'), null, 40, 'card') is not null;
select tests.assert((public.event_report(tests.r('ev')) -> 'event' -> 'locked_at') = 'null'::jsonb, 'an open event has no locked time');
update public.events set status = 'locked' where id in (tests.r('ev'), tests.r('old'), tests.r('gone'));
select public.trash_event(tests.r('gone'));
select tests.assert((public.event_report(tests.r('ev')) -> 'event' ->> 'locked_at')::timestamptz = now() or (public.event_report(tests.r('ev')) -> 'event' ->> 'locked_at') is not null, 'locking it records when');

\echo '--- what the organizer gets'
do $$
declare p jsonb := public.event_report(tests.r('ev'));
begin
  perform tests.assert(jsonb_array_length(p -> 'scores') = 2, 'only scores that count: no replaced or practice ones');
  perform tests.assert((p -> 'scores' -> 0 ->> 3)::int = 1 and (p -> 'scores' -> 0 ->> 9)::int = 1, 'a corrected target is the corrected result, and says so');
  perform tests.assert(not exists (select 1 from jsonb_array_elements(p -> 'scores') x where (x ->> 5)::bigint > extract(epoch from now()) + 1), 'a phone clock that runs ahead doesn''t put scores in the future');
  perform tests.assert((p -> 'side_games' -> 0 -> 'payments' -> 0 ->> 'amount')::numeric = 12.5, 'money from side games is in it');
  perform tests.assert(p -> 'stations' -> 0 -> 'presentations' -> 0 ->> 'kind' = 'true_pair', 'with how each station throws');
  perform tests.assert(jsonb_array_length(p -> 'past') = 1 and p -> 'past' -> 0 ->> 'name' = 'Spring Shoot' and (p -> 'past' -> 0 ->> 'side_money')::numeric = 40,
    'earlier locked shoots are in it, deleted ones aren''t');
  perform tests.assert(position('private.test' in p::text) = 0 and position('555-0100' in p::text) = 0 and position('is_minor' in p::text) = 0, 'no contact details or under-18 flag');
  perform tests.assert(jsonb_array_length(public.event_report(tests.r('old')) -> 'past') = 0, 'a later shoot isn''t an earlier one');
end $$;
update public.events set status = 'live' where id = tests.r('ev');
select tests.assert((public.event_report(tests.r('ev')) -> 'event' -> 'locked_at') = 'null'::jsonb, 'reopening clears the locked time');
reset role;

\echo '--- nobody else'
select tests.login('7c000000-0000-4000-8000-0000000000b1');
set role authenticated;
select tests.expect_error($$select public.event_report(tests.r('ev'))$$, 'Only the people who organize');
reset role;
select tests.login('7c000000-0000-4000-8000-0000000000d1');
set role authenticated;
select tests.expect_error($$select public.event_report(tests.r('ev'))$$, 'Only the people who organize');
reset role;
insert into r select 'code', volunteer_code from public.events where id = tests.r('ev');
select tests.login('7c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
select public.join_event_by_code((select v from r where k = 'code'), 'Pat') is not null;
select tests.expect_error($$select public.event_report(tests.r('ev'))$$, 'Only the people who organize');
reset role;
set role anon;
select tests.expect_error($$select public.event_report(tests.r('ev'))$$, 'permission denied');
reset role;

\echo 'ALL EVENT REPORT TESTS PASSED'
