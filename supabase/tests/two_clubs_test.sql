-- Two clubs on Birdline: nothing of one shows in, or can be changed from, the other.
-- Runs last (reuses tests.* helpers and layouts from the other files).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

-- Pine (A) and Oak (B). Val coaches both. Pat has a child in each. Ann coaches A only and is a parent in B.
insert into auth.users (id, email, email_confirmed_at) values
  ('2c000000-0000-4000-8000-0000000000a1', 'ann@two.test', now()),
  ('2c000000-0000-4000-8000-0000000000b1', 'bob@two.test', now()),
  ('2c000000-0000-4000-8000-0000000000c1', 'val@two.test', now()),
  ('2c000000-0000-4000-8000-0000000000d1', 'pat@two.test', now()),
  ('2c000000-0000-4000-8000-0000000000e1', 'boss@two.test', now());
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
insert into public.organizations (id, name, slug) values
  ('2a000000-0000-4000-8000-000000000001', 'Pine Club', 'pine'), ('2b000000-0000-4000-8000-000000000001', 'Oak Club', 'oak');
insert into public.org_members (org_id, user_id, role, email) values
  ('2a000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-0000000000a1', 'coach', 'ann@two.test'),
  ('2b000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-0000000000b1', 'owner', 'bob@two.test'),
  ('2a000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-0000000000c1', 'coach', 'val@two.test'),
  ('2b000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-0000000000c1', 'organizer', 'val@two.test'),
  ('2a000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-0000000000e1', 'organizer', 'boss@two.test');
create temp table t (k text primary key, v uuid);
grant all on t to authenticated;

\echo '--- each club sets up its own'
select tests.login('2c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into public.club_members (org_id, id, first_name, last_name) values
  ('2a000000-0000-4000-8000-000000000001', '2d000000-0000-4000-8000-0000000000a1', 'Piper', 'Pine'),
  ('2a000000-0000-4000-8000-000000000001', '2d000000-0000-4000-8000-0000000000a2', 'Percy', 'Pine');
insert into public.guardians (member_id, email) values ('2d000000-0000-4000-8000-0000000000a1', 'pat@two.test');
insert into t values ('pa', public.create_practice('2026-12-19', 'Pine practice', null, array['2d000000-0000-4000-8000-0000000000a1', '2d000000-0000-4000-8000-0000000000a2']::uuid[]));
select tests.assert((select org_id from public.events where id = (select v from t where k = 'pa')) = '2a000000-0000-4000-8000-000000000001', 'with one club, a practice goes to it');
insert into t values ('ra', public.add_practice_round((select v from t where k = 'pa'), 'skeet', tests.skeet_layout()));
insert into public.practice_notes (event_id, member_id, note) values ((select v from t where k = 'pa'), '2d000000-0000-4000-8000-0000000000a1', 'Pine note');
reset role;

select tests.login('2c000000-0000-4000-8000-0000000000b1');
set role authenticated;
insert into public.club_members (org_id, id, first_name, last_name) values
  ('2b000000-0000-4000-8000-000000000001', '2d000000-0000-4000-8000-0000000000b1', 'Olive', 'Oak'),
  ('2b000000-0000-4000-8000-000000000001', '2d000000-0000-4000-8000-0000000000b2', 'Otto', 'Oak');
insert into public.guardians (member_id, email) values
  ('2d000000-0000-4000-8000-0000000000b1', 'pat@two.test'), ('2d000000-0000-4000-8000-0000000000b2', 'ann@two.test');
insert into t values ('pb', public.create_practice('2026-12-20', 'Oak practice', null, array['2d000000-0000-4000-8000-0000000000b1', '2d000000-0000-4000-8000-0000000000b2']::uuid[]));
insert into t values ('rb', public.add_practice_round((select v from t where k = 'pb'), 'skeet', tests.skeet_layout()));
reset role;

\echo '--- a coach of one club and the other club'
select tests.login('2c000000-0000-4000-8000-0000000000a1');
set role authenticated;
select tests.assert((select count(*) from public.club_members where org_id <> '2a000000-0000-4000-8000-000000000001') = 0
                    and (select count(*) from public.club_members) = 2, 'a coach reads only their own club''s roster');
select tests.assert((select count(*) from public.guardians) = 1, 'and only their own club''s parent emails');
select tests.assert((select count(*) from public.events where kind = 'practice') = 1, 'and only their own club''s practices');
select tests.assert((select count(*) from public.shooters where event_id = (select v from t where k = 'pb')) = 0, 'not the other club''s attendance');
do $$
declare
  oak_ev uuid := (select v from t where k = 'pb');
  pine_ev uuid := (select v from t where k = 'pa');
  n int;
begin
  perform tests.assert(not public.is_admin(oak_ev) and not public.is_staff(oak_ev), 'no role on the other club''s practice');
  perform tests.expect_error(format('select public.add_practice_round(%L, %L, tests.skeet_layout())', oak_ev, 'skeet'), 'Only coaches');
  perform tests.expect_error(format('select public.add_practice_shooters(%L, %L)', oak_ev, '{2d000000-0000-4000-8000-0000000000b1}'), 'Only coaches');
  perform tests.expect_error(format('select public.archive_event(%L)', oak_ev), 'Only the people who run');
  perform tests.expect_error(format('select public.trash_event(%L)', oak_ev), 'Only the people who run');
  perform tests.expect_error(format('select public.side_games_state(%L)', oak_ev), '.');
  perform tests.expect_error($q$select public.create_practice('2026-12-21', 'X', null, '{}', 5, '2b000000-0000-4000-8000-000000000001')$q$, 'Only the club''s coaches');
  perform tests.expect_error($q$insert into public.club_members (org_id, first_name) values ('2b000000-0000-4000-8000-000000000001', 'Spy')$q$, 'row-level security');
  perform tests.expect_error($q$insert into public.guardians (member_id, email) values ('2d000000-0000-4000-8000-0000000000b1', 'ann@two.test')$q$, 'row-level security');
  update public.club_members set first_name = 'Hacked' where id = '2d000000-0000-4000-8000-0000000000b1';
  get diagnostics n = row_count;
  perform tests.assert(n = 0, 'the other club''s roster can''t be edited');
  delete from public.guardians where member_id = '2d000000-0000-4000-8000-0000000000b1';
  get diagnostics n = row_count;
  perform tests.assert(n = 0, 'nor its parent emails removed');
  -- Another club's shooters can't be pulled into this club's practice.
  perform tests.assert(public.add_practice_shooters(pine_ev, array['2d000000-0000-4000-8000-0000000000b1']::uuid[]) = 0, 'another club''s shooter isn''t added to a practice');
  perform tests.expect_error(format('insert into public.shooters (event_id, first_name, last_name, member_id) values (%L, %L, %L, %L)', pine_ev, 'Olive', 'Oak', '2d000000-0000-4000-8000-0000000000b1'), 'this club''s roster');
  perform tests.expect_error(format('insert into public.practice_notes (event_id, member_id, note) values (%L, %L, %L)', pine_ev, '2d000000-0000-4000-8000-0000000000b1', 'x'), 'this club''s roster');
  perform tests.expect_error(format('update public.events set org_id = %L where id = %L', '2b000000-0000-4000-8000-000000000001', pine_ev), 'another organization');
  perform tests.expect_error(format('update public.events set kind = %L where id = %L', 'event', pine_ev), 'can''t become');
end $$;
-- Ann is a coach in Pine and a parent in Oak: each page shows only what that place allows.
do $$ begin perform public.claim_club_access(); end $$;
do $$
declare a jsonb := public.members_practice_data('pine'); b jsonb := public.members_practice_data('oak');
begin
  perform tests.assert(a ->> 'role' = 'coach' and jsonb_array_length(a -> 'members') = 2 and jsonb_array_length(a -> 'practices') = 1 and a -> 'team' ->> 'slug' = 'pine', 'coach in one club');
  perform tests.assert(a::text not like '%Oak%', 'with nothing of the other club in it');
  perform tests.assert(b ->> 'role' = 'parent' and b -> 'members' @> '[{"name": "Otto Oak"}]' and jsonb_array_length(b -> 'members') = 1, 'parent in the other');
  perform tests.assert(b::text not like '%2d000000-0000-4000-8000-0000000000b1%' and b::text not like '%Pine%', 'seeing only their own shooter there');
  perform tests.expect_error('select public.members_practice_data()', 'more than one club');
  perform tests.assert(jsonb_array_length(public.claim_club_access() -> 'clubs') = 1, 'the coaches'' app lists only the club they coach');
end $$;
reset role;

\echo '--- a coach of both clubs'
select tests.login('2c000000-0000-4000-8000-0000000000c1');
set role authenticated;
do $$
declare p uuid;
begin
  perform tests.assert((select jsonb_agg(c ->> 'slug') from jsonb_array_elements(public.claim_club_access() -> 'clubs') c) = '["oak", "pine"]', 'both clubs are listed');
  perform tests.expect_error($q$select public.create_practice('2026-12-21', 'X', null, '{}')$q$, 'Choose which club');
  p := public.create_practice('2026-12-21', 'Oak two', null, array['2d000000-0000-4000-8000-0000000000a1', '2d000000-0000-4000-8000-0000000000b1']::uuid[], 5, '2b000000-0000-4000-8000-000000000001');
  perform tests.assert((select count(*) from public.shooters where event_id = p) = 1, 'a practice takes only shooters from its own club');
  perform tests.assert(public.members_practice_data('pine')::text not like '%Oak%' and public.members_practice_data('oak')::text not like '%Pine%', 'each club''s page stays its own');
  perform tests.expect_error($q$update public.club_members set org_id = '2b000000-0000-4000-8000-000000000001' where id = '2d000000-0000-4000-8000-0000000000a1'$q$, 'another organization');
  perform public.purge_event(p, 'Oak two') from (select public.trash_event(p)) x;
end $$;
reset role;

\echo '--- a parent with a child in each club'
select tests.login('2c000000-0000-4000-8000-0000000000d1');
set role authenticated;
do $$
declare c jsonb := public.claim_club_access();
begin
  perform tests.assert((c ->> 'shooters')::int = 2 and c -> 'clubs' = '[]'::jsonb, 'one sign-in links both children');
  perform tests.assert(public.members_practice_data('pine') -> 'members' -> 0 ->> 'name' = 'Piper Pine' and jsonb_array_length(public.members_practice_data('pine') -> 'members') = 1, 'one child on one club''s page');
  perform tests.assert(public.members_practice_data('oak') -> 'members' -> 0 ->> 'name' = 'Olive Oak' and jsonb_array_length(public.members_practice_data('oak') -> 'members') = 1, 'the other child on the other''s');
  perform tests.assert(public.members_practice_data('pine') -> 'practices' -> 0 -> 'notes' ->> '2d000000-0000-4000-8000-0000000000a1' = 'Pine note', 'with the coach''s note');
  perform tests.assert(public.members_practice_data('poth') ->> 'role' is null and public.members_practice_data('nowhere') ->> 'role' is null, 'nothing at clubs they''re not part of');
end $$;
reset role;

\echo '--- an organizer''s event stays put'
select tests.login('2c000000-0000-4000-8000-0000000000e1');
set role authenticated;
insert into t values ('shoot', public.create_event('Pine Shoot', 'PINE26', '1111', '2222'));
select tests.expect_error($$update public.events set org_id = '2b000000-0000-4000-8000-000000000001', kind = 'practice' where id = (select v from t where k = 'shoot')$$, 'another organization');
select tests.expect_error($$update public.events set kind = 'practice' where id = (select v from t where k = 'shoot')$$, 'can''t become');
update public.events set name = 'Pine Open' where id = (select v from t where k = 'shoot');
select tests.assert((select name from public.events where id = (select v from t where k = 'shoot')) = 'Pine Open', 'other changes still save');
select tests.assert(jsonb_array_length(public.my_events()) = 1, 'and it is on their list');
reset role;

\echo '--- leaving the club ends control of events you created'
-- Demoted to coach: no longer runs events.
update public.org_members set role = 'coach' where user_id = '2c000000-0000-4000-8000-0000000000e1';
select tests.login('2c000000-0000-4000-8000-0000000000e1');
set role authenticated;
select tests.assert(not public.is_admin((select v from t where k = 'shoot')), 'an organizer made a coach no longer runs the event they created');
reset role;
delete from public.org_members where user_id = '2c000000-0000-4000-8000-0000000000e1';
select tests.login('2c000000-0000-4000-8000-0000000000e1');
set role authenticated;
do $$
declare s uuid := (select v from t where k = 'shoot'); n int;
begin
  perform tests.assert(not public.is_admin(s) and not public.is_staff(s), 'someone removed no longer runs the event they created');
  perform tests.assert(jsonb_array_length(public.my_events()) = 0 and (public.my_account() ->> 'staff_events')::int = 0, 'it leaves their list');
  perform tests.assert((select count(*) from public.events) = 0, 'and they can''t read it');
  update public.events set name = 'Mine' where id = s;
  get diagnostics n = row_count;
  perform tests.assert(n = 0, 'or change it');
  perform tests.expect_error(format('select public.trash_event(%L)', s), 'Only the people who run');
end $$;
reset role;
select tests.assert(exists (select 1 from public.events where id = (select v from t where k = 'shoot')), 'the event stays with the club');
insert into public.org_members (org_id, user_id, role, email) values
  ('2a000000-0000-4000-8000-000000000001', '2c000000-0000-4000-8000-0000000000e1', 'organizer', 'boss@two.test');
select tests.login('2c000000-0000-4000-8000-0000000000e1');
set role authenticated;
select tests.assert(public.is_admin((select v from t where k = 'shoot')), 'coming back as an organizer brings it back');
reset role;

\echo '--- a suspended club'
update public.organizations set suspended_at = now() where slug = 'pine';
select tests.login('2c000000-0000-4000-8000-0000000000a1');
set role authenticated;
select tests.assert((select count(*) from public.club_members) = 0 and public.claim_club_access() -> 'clubs' = '[]'::jsonb, 'its coaches lose access');
reset role;
select tests.login('2c000000-0000-4000-8000-0000000000d1');
set role authenticated;
select tests.assert(public.members_practice_data('pine') ->> 'role' is null and public.members_practice_data() -> 'team' ->> 'slug' = 'oak', 'its members page closes; the parent''s other club still works');
reset role;
select tests.assert(public.team_look('pine') is null, 'and its address shows nothing');
update public.organizations set suspended_at = null where slug = 'pine';

select tests.expect_error($$insert into public.events (name, join_code, scorer_pin_hash, referee_pin_hash, kind) values ('Orphan', 'ORPHAN1', 'x', 'x', 'practice')$$, 'events_practice_has_org');

\echo 'ALL TWO-CLUB TESTS PASSED'
