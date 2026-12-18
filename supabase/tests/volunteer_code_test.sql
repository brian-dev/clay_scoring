-- Volunteer sign-in by QR code: who can see, replace and use the code.
-- Runs last (reuses tests.* helpers).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email, email_confirmed_at) values
  ('5c000000-0000-4000-8000-0000000000a1', 'org@qr.test', now()), ('5c000000-0000-4000-8000-0000000000a2', 'other@qr.test', now()),
  ('5c000000-0000-4000-8000-0000000000b1', 'coach@qr.test', now());
insert into auth.users (id, is_anonymous) values ('5c000000-0000-4000-8000-0000000000c1', true), ('5c000000-0000-4000-8000-0000000000c2', true)
  on conflict do nothing;
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
insert into public.organizations (id, name, slug) values
  ('5a000000-0000-4000-8000-000000000001', 'QR Club', 'qr-club'), ('5a000000-0000-4000-8000-000000000002', 'Other Club', 'other-qr-club');
insert into public.org_members (org_id, user_id, role, email) values
  ('5a000000-0000-4000-8000-000000000001', '5c000000-0000-4000-8000-0000000000a1', 'organizer', 'org@qr.test'),
  ('5a000000-0000-4000-8000-000000000001', '5c000000-0000-4000-8000-0000000000b1', 'coach', 'coach@qr.test'),
  ('5a000000-0000-4000-8000-000000000002', '5c000000-0000-4000-8000-0000000000a2', 'organizer', 'other@qr.test');
create temp table q (k text primary key, v text);
grant all on q to authenticated, anon;

\echo '--- organizers see the code; nobody else does'
select tests.assert((select count(distinct volunteer_code) = count(*) and min(length(volunteer_code)) >= 24 from public.events), 'every event has its own long code');
select tests.login('5c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into q values ('ev', public.create_event('QR Shoot', 'QR27', '1111', '2222')::text);
insert into q select 'code', public.volunteer_code(v::uuid) from q where k = 'ev';
select tests.assert((select length(v) >= 24 from q where k = 'code'), 'the organizer gets the code');
select tests.expect_error($$select volunteer_code from public.events$$, 'permission denied');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000a2');
set role authenticated;
select tests.expect_error($$select public.volunteer_code((select v::uuid from q where k = 'ev'))$$, 'Only an event organizer');
select tests.expect_error($$select public.replace_volunteer_code((select v::uuid from q where k = 'ev'))$$, 'Only an event organizer');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000b1');
set role authenticated;
select tests.expect_error($$select public.volunteer_code((select v::uuid from q where k = 'ev'))$$, 'Only an event organizer');
reset role;

\echo '--- a volunteer scans it'
set role anon;
select tests.assert((select event_name from public.event_by_volunteer_code((select v from q where k = 'code'))) = 'QR Shoot', 'the phone can name the event before signing in');
select tests.assert((select count(*) from public.event_by_volunteer_code('QR27')) = 0, 'the event code is not a sign-in code');
select tests.assert((select count(*) from public.event_by_volunteer_code(null)) = 0, 'no code finds nothing');
select tests.expect_error($$select * from public.join_event_by_code('x', 'Pat')$$, 'permission denied');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
select tests.expect_error($$select * from public.join_event_by_code((select v from q where k = 'code'), '  ')$$, 'enter your name');
select tests.expect_error($$select * from public.join_event_by_code('nope', 'Pat')$$, 'no longer works');
do $$
declare r record; ev uuid := (select v::uuid from q where k = 'ev');
begin
  select * into r from public.join_event_by_code((select v from q where k = 'code'), ' Pat ');
  perform tests.assert(r.role = 'scorer' and r.event_id = ev and r.event_name = 'QR Shoot', 'scanning signs in as a scorer');
  select * into r from public.join_event_by_code((select v from q where k = 'code'), 'Pat S.');
  perform tests.assert((select count(*) from public.staff where user_id = auth.uid()) = 1, 'scanning twice keeps one staff row');
  select * into r from public.join_event('QR27', '1111', 'Pat S.');
  perform tests.assert((select count(*) from public.staff where user_id = auth.uid()) = 1, 'the PIN still works and is the same scorer');
  perform tests.assert(public.is_staff(ev) and not public.is_admin(ev), 'they can score but not organize');
  perform tests.assert(not public.has_role(ev, array['admin', 'referee']::public.staff_role[]), 'and are not a referee');
end $$;
select tests.expect_error($$select public.volunteer_code((select v::uuid from q where k = 'ev'))$$, 'Only an event organizer');
reset role;

\echo '--- replacing the code'
select tests.login('5c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into q select 'code2', public.replace_volunteer_code(v::uuid) from q where k = 'ev';
select tests.assert((select count(distinct v) from q where k in ('code', 'code2')) = 2, 'the organizer gets a new code');
select tests.assert(public.volunteer_code((select v::uuid from q where k = 'ev')) = (select v from q where k = 'code2'), 'and sees it from then on');
reset role;
set role anon;
select tests.assert((select count(*) from public.event_by_volunteer_code((select v from q where k = 'code'))) = 0, 'the old code finds nothing');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000c2', true);
set role authenticated;
select tests.expect_error($$select * from public.join_event_by_code((select v from q where k = 'code'), 'Late')$$, 'no longer works');
select tests.assert((select role from public.join_event_by_code((select v from q where k = 'code2'), 'Late')) = 'scorer', 'the new code works');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
select tests.assert(public.is_staff((select v::uuid from q where k = 'ev')), 'someone already signed in stays signed in');
reset role;

\echo '--- closed events and practices'
select tests.login('5c000000-0000-4000-8000-0000000000a1');
set role authenticated;
select public.archive_event((select v::uuid from q where k = 'ev'));
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000c2', true);
set role authenticated;
select tests.expect_error($$select * from public.join_event_by_code((select v from q where k = 'code2'), 'Late')$$, 'archived');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000a1');
set role authenticated;
select public.unarchive_event((select v::uuid from q where k = 'ev'));
select public.trash_event((select v::uuid from q where k = 'ev'));
reset role;
set role anon;
select tests.assert((select count(*) from public.event_by_volunteer_code((select v from q where k = 'code2'))) = 0, 'an event in Trash can''t be found');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000c2', true);
set role authenticated;
select tests.expect_error($$select * from public.join_event_by_code((select v from q where k = 'code2'), 'Late')$$, 'deleted');
reset role;
select tests.login('5c000000-0000-4000-8000-0000000000b1');
set role authenticated;
insert into q values ('prac', public.create_practice('2027-01-10', 'Practice', null, '{}')::text);
select tests.assert(public.volunteer_code((select v::uuid from q where k = 'prac')) is null, 'a practice has no sign-in sheet');
reset role;
insert into q select 'pcode', volunteer_code from public.events where id = (select v::uuid from q where k = 'prac');
select tests.login('5c000000-0000-4000-8000-0000000000c2', true);
set role authenticated;
select tests.expect_error($$select * from public.join_event_by_code((select v from q where k = 'pcode'), 'Pat')$$, 'no longer works');
reset role;
\echo 'ALL VOLUNTEER SIGN-IN TESTS PASSED'
