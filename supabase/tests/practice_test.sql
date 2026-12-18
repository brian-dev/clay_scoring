-- Practice tracker tests: club access, practices and rounds, miss tags, and what the team
-- site's members area can see. Runs after database_test.sql (reuses its tests.* helpers).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

-- Layout helpers: trap singles (5 rotations × 5 singles) and a two-station skeet round.
create function tests.trap_layout() returns jsonb language sql as $$
  select jsonb_build_object('turn_order', 'squad-rotation', 'stations', jsonb_agg(jsonb_build_object(
    'number', r, 'name', 'Rotation ' || r,
    'presentations', (select jsonb_agg(jsonb_build_object('ord', s, 'kind', 'single', 'target_count', 1)) from generate_series(1, 5) s),
    'targets', (select jsonb_agg(jsonb_build_object('label', 'Shot ' || s, 'rotation', r)) from generate_series(1, 5) s)) order by r))
  from generate_series(1, 5) r;
$$;
create function tests.skeet_layout() returns jsonb language sql as $$
  select '{"turn_order": "one-at-a-time", "stations": [
    {"number": 1, "name": "Station 1",
     "presentations": [{"ord": 1, "kind": "single", "target_count": 1}, {"ord": 2, "kind": "single", "target_count": 1},
                       {"ord": 3, "kind": "true_pair", "target_count": 2}],
     "targets": [{"label": "High house", "house": "H"}, {"label": "Low house", "house": "L"},
                 {"label": "Double · H 1st", "house": "H", "pair": 1, "shot": 1}, {"label": "Double · L 2nd", "house": "L", "pair": 1, "shot": 2}]},
    {"number": 2, "name": "Station 2",
     "presentations": [{"ord": 1, "kind": "single", "target_count": 1}, {"ord": 2, "kind": "single", "target_count": 1}],
     "targets": [{"label": "High house", "house": "H"}, {"label": "Low house", "house": "L"}]}]}'::jsonb;
$$;
create function tests.ptap(p_shooter uuid, p_station uuid, p_squad uuid, p_target int, p_result text,
                           p_tag text default null, p_supersedes uuid default null)
returns jsonb language sql volatile as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', gen_random_uuid(), 'shooter_id', p_shooter, 'station_id', p_station, 'squad_id', p_squad,
    'target_no', p_target, 'result', p_result, 'kind', 'official', 'miss_tag', p_tag,
    'device_id', 'cccccccc-0000-4000-8000-000000000009', 'device_ts', now(), 'supersedes_id', p_supersedes));
$$;
grant execute on all functions in schema tests to anon, authenticated;

-- People. Board and coach sign in with verified emails; one person never verified theirs.
insert into auth.users (id, email, email_confirmed_at) values
  ('dddddddd-0000-4000-8000-0000000000b1', 'Board@Example.test', now()),
  ('dddddddd-0000-4000-8000-0000000000c1', 'coach@example.test', now()),
  ('dddddddd-0000-4000-8000-0000000000a1', 'parent.a@example.test', now()),
  ('dddddddd-0000-4000-8000-0000000000a2', 'parent.b@example.test', now()),
  ('dddddddd-0000-4000-8000-0000000000e1', 'stranger@example.test', now()),
  ('dddddddd-0000-4000-8000-0000000000f1', 'coach2@example.test', null);
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
-- The club, with its owner ("board"). Everyone else comes in by invite.
insert into public.organizations (id, name, slug) values ('0c000000-0000-4000-8000-000000000001', 'Practice Club', 'practice-club');
insert into public.org_members (org_id, user_id, role, email) values
  ('0c000000-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000b1', 'owner', 'board@example.test');

\echo '--- club access'
select tests.login('dddddddd-0000-4000-8000-0000000000e1');
set role authenticated;
select tests.assert(public.claim_club_access() -> 'clubs' = '[]'::jsonb, 'someone with no club gets no roles');
select tests.assert(public.members_practice_data() ->> 'role' is null, 'and sees no members data');
select tests.assert(public.members_practice_data('practice-club') ->> 'role' is null, 'not even by naming the club');
select tests.expect_error($$select public.create_practice(current_date, 'Practice', null, '{}')$$, 'Only the club''s coaches');
select tests.expect_error($$select public.create_practice(current_date, 'Practice', null, '{}', 5, '0c000000-0000-4000-8000-000000000001')$$, 'Only the club''s coaches');
select tests.expect_error($$insert into public.club_members (org_id, first_name) values ('0c000000-0000-4000-8000-000000000001', 'Sneaky')$$, 'row-level security');
select tests.assert((select count(*) from public.club_members) = 0, 'the roster is hidden from non-coaches');
reset role;

select tests.login('dddddddd-0000-4000-8000-000000000001', true);
set role authenticated;
select tests.assert(public.claim_club_access() ->> 'email' is null, 'anonymous volunteers have no email to claim with');
reset role;

create temp table invs (k text primary key, v uuid);
grant all on invs to authenticated;
select tests.login('dddddddd-0000-4000-8000-0000000000b1');
set role authenticated;
select tests.assert(public.claim_club_access() -> 'clubs' -> 0 ->> 'role' = 'owner' and public.claim_club_access() -> 'clubs' -> 0 ->> 'slug' = 'practice-club',
  'an owner sees their club');
insert into invs values ('coach', public.create_invite('0c000000-0000-4000-8000-000000000001', ' Coach@Example.test ', 'coach')),
                        ('coach2', public.create_invite('0c000000-0000-4000-8000-000000000001', 'coach2@example.test', 'coach'));
reset role;

select tests.login('dddddddd-0000-4000-8000-0000000000f1');
set role authenticated;
select tests.expect_error(format('select public.accept_invite(%L)', (select v from invs where k = 'coach2')), 'different email');
select tests.assert(public.claim_club_access() -> 'clubs' = '[]'::jsonb, 'an unverified email gets no access');
reset role;

\echo '--- coach sets up the roster and parents'
select tests.login('dddddddd-0000-4000-8000-0000000000c1');
set role authenticated;
select public.accept_invite((select v from invs where k = 'coach'));
select tests.assert(public.claim_club_access() -> 'roles' = '["coach"]'::jsonb, 'the coach is in');
insert into public.club_members (org_id, id, first_name, last_name, is_minor, division) values
  ('0c000000-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000001', 'Kaylee', 'Sanders', true, 'Intermediate'),
  ('0c000000-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002', 'Mason', 'Bauer', true, 'Junior'),
  ('0c000000-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000003', 'Riley', 'Garza', false, 'Collegiate'),
  ('0c000000-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000004', 'Wyatt', 'Hale', true, 'Junior');
insert into public.guardians (member_id, email) values
  ('eeeeeeee-0000-4000-8000-000000000001', 'parent.a@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000004', 'parent.a@example.test'),
  ('eeeeeeee-0000-4000-8000-000000000002', 'parent.b@example.test');
select tests.expect_error(
  $$insert into public.guardians (member_id, email, user_id) values ('eeeeeeee-0000-4000-8000-000000000003', 'x@example.test', auth.uid())$$,
  'row-level security');
select tests.expect_error($$select public.create_invite('0c000000-0000-4000-8000-000000000001', 'x@example.test', 'coach')$$, 'only owners and organizers');

\echo '--- practices and rounds'
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated;
do $$
declare
  v uuid;
  r1 uuid;
  r2 uuid;
begin
  v := public.create_practice('2026-12-12', 'Saturday practice', 'Poth range',
    array['eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002', 'eeeeeeee-0000-4000-8000-000000000003']::uuid[], 2);
  insert into ids values ('ev', v);
  perform tests.assert((select kind from public.events where id = v) = 'practice', 'practice is an event of kind practice');
  perform tests.assert(public.is_admin(v), 'coaches are organizers on every practice without a PIN');
  perform tests.assert((select count(*) from public.shooters where event_id = v and member_id is not null) = 3, 'attendees come from the roster');
  perform tests.assert((select count(*) from public.squads where event_id = v) = 2, 'attendees are put in groups of the chosen size');
  perform tests.assert((select count(*) from public.courses where event_id = v) = 0, 'a practice starts with no rounds');

  perform tests.assert(public.add_practice_shooters(v, array['eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000004']::uuid[], 2) = 1,
    'adding a late arrival skips shooters already there');
  perform tests.assert((select count(*) from public.squads where event_id = v) = 2, 'the late arrival fills the group with room');

  r1 := public.add_practice_round(v, 'trap_singles', tests.trap_layout());
  r2 := public.add_practice_round(v, 'skeet', tests.skeet_layout());
  insert into ids values ('r1', r1), ('r2', r2);
  perform tests.assert((select round_no from public.courses where id = r2) = 2, 'rounds are numbered in order');
  perform tests.assert((select sum(target_count) from public.stations where course_id = r1) = 25, 'trap round throws 25 targets');
  perform tests.assert((select turn_order from public.courses where id = r1) = 'squad-rotation', 'trap is shot down the line');
  perform tests.assert((select target_meta -> 2 ->> 'house' from public.stations where course_id = r2 and number = 1) = 'H',
    'each target keeps where it came from');
  perform tests.assert((select count(*) from public.presentations p join public.stations s on s.id = p.station_id where s.course_id = r2) = 5,
    'presentations are saved');
  perform tests.assert((select array_agg(start_post order by start_post) from public.round_entries where course_id = r1) = '{1,1,2,2}',
    'trap start posts follow each group''s shooting order');
  perform tests.assert((select count(*) from public.round_entries where course_id = r2 and start_post is null) = 4, 'skeet has no start posts');
  update public.round_entries set yardage = 20 where course_id = r1;
end $$;
select tests.expect_error(
  $$select public.add_practice_round((select v from ids where k = 'ev'), 'sporting', '{"stations": []}')$$, 'at least one station');
select tests.expect_error(
  $$select public.add_practice_round((select v from ids where k = 'ev'), 'sporting',
    '{"stations": [{"number": 1, "presentations": [{"ord": 1, "kind": "true_pair", "target_count": 2}], "targets": [{"label": "x"}]}]}')$$,
  'do not match');
select tests.expect_error(
  $$select public.add_practice_round((select v from ids where k = 'ev'), 'sporting',
    '{"stations": [{"number": 1, "presentations": [{"ord": 1, "kind": "true_pair", "target_count": 1}], "targets": [{"label": "x"}]}]}')$$,
  'pairs 2');
select tests.expect_error(
  $$select public.add_practice_round('00000000-0000-4000-8000-000000000001', 'trap_singles', tests.trap_layout())$$, 'Only coaches');

\echo '--- scoring a practice'
do $$
declare
  ev uuid := (select ids.v from ids where k = 'ev');
  kaylee uuid := (select id from public.shooters where event_id = ev and member_id = 'eeeeeeee-0000-4000-8000-000000000001');
  mason uuid := (select id from public.shooters where event_id = ev and member_id = 'eeeeeeee-0000-4000-8000-000000000002');
  sq_k uuid := (select squad_id from public.squad_members where shooter_id = kaylee);
  sq_m uuid := (select squad_id from public.squad_members where shooter_id = mason);
  st1 uuid := (select id from public.stations where course_id = (select ids.v from ids where k = 'r2') and number = 1);
  st2 uuid := (select id from public.stations where course_id = (select ids.v from ids where k = 'r2') and number = 2);
  trap1 uuid := (select id from public.stations where course_id = (select ids.v from ids where k = 'r1') and number = 1);
  res jsonb;
  miss_id uuid;
begin
  -- Skeet station 1 for Kaylee: H hit, L miss (then tagged "behind"), double: gun problem, then hit, then miss "over".
  res := public.record_taps(jsonb_build_array(tests.ptap(kaylee, st1, sq_k, 1, 'hit'), tests.ptap(kaylee, st1, sq_k, 2, 'miss')));
  perform tests.assert(tests.statuses(res) = 'ok,ok', 'coach taps are accepted without joining');
  miss_id := (select id from public.score_events where shooter_id = kaylee and station_id = st1 and target_no = 2);
  res := public.record_taps(jsonb_build_array(
    tests.ptap(kaylee, st1, sq_k, 2, 'miss', 'behind', miss_id),
    tests.ptap(kaylee, st1, sq_k, 3, 'miss', 'malfunction'),
    tests.ptap(kaylee, st1, sq_k, 3, 'hit'),
    tests.ptap(kaylee, st1, sq_k, 4, 'miss', 'over'),
    tests.ptap(kaylee, st1, sq_k, 4, 'hit', 'over'),
    tests.ptap(kaylee, st1, sq_k, 4, 'miss', 'malfunction', miss_id)));
  perform tests.assert(tests.statuses(res) = 'ok,ok,ok,ok,rejected,rejected', 'miss tags recorded; hits and malfunction corrections cannot be tagged');
  perform tests.assert(res -> 4 ->> 'reason' like '%only a miss%', 'a tagged hit is refused');
  perform tests.assert((select count(*) from public.effective_scores where shooter_id = kaylee and station_id = st1) = 4,
    'a gun problem does not take the target''s place');
  perform tests.assert((select miss_tag from public.effective_scores where shooter_id = kaylee and station_id = st1 and target_no = 2) = 'behind',
    'tagging a miss replaces the untagged miss');

  -- Station 2 and a confirm: practices never lock or feed the leaderboards.
  res := public.record_taps(jsonb_build_array(tests.ptap(kaylee, st2, sq_k, 1, 'hit'), tests.ptap(kaylee, st2, sq_k, 2, 'hit')));
  perform tests.assert(public.confirm_station(sq_k, st2) ->> 'status' = 'practice', 'confirming a practice station is a no-op');
  res := public.record_taps(jsonb_build_array(tests.ptap(kaylee, st2, sq_k, 2, 'miss', null,
           (select id from public.score_events where station_id = st2 and target_no = 2 and shooter_id = kaylee))));
  perform tests.assert(tests.statuses(res) = 'ok', 'a coach can still fix a practice score afterwards');
  perform tests.assert(not exists (select 1 from public.standings_builds where event_id = ev), 'practices never trigger a standings build');

  -- Mason shoots trap rotation 1: 4 of 5.
  res := public.record_taps(jsonb_build_array(
    tests.ptap(mason, trap1, sq_m, 1, 'hit'), tests.ptap(mason, trap1, sq_m, 2, 'hit'), tests.ptap(mason, trap1, sq_m, 3, 'miss', 'ahead'),
    tests.ptap(mason, trap1, sq_m, 4, 'hit'), tests.ptap(mason, trap1, sq_m, 5, 'hit')));
  perform tests.assert(tests.statuses(res) = 'ok,ok,ok,ok,ok', 'trap taps recorded');
  perform tests.assert((select display_name from public.staff where event_id = ev and user_id = auth.uid()) = 'coach@example.test',
    'taps say which coach scored them');

  insert into public.practice_notes (event_id, member_id, note, author)
  values (ev, 'eeeeeeee-0000-4000-8000-000000000001', 'Late on the low house double.', auth.uid());
end $$;
reset role;

\echo '--- what the members area shows'
select tests.login('dddddddd-0000-4000-8000-0000000000c1');
set role authenticated;
do $$
declare
  d jsonb := public.members_practice_data();
  p jsonb := (select x from jsonb_array_elements(d -> 'practices') x where x ->> 'name' = 'Saturday practice');
  skeet jsonb := p -> 'rounds' -> 1;
  k jsonb := (select x from jsonb_array_elements(skeet -> 'scores') x where x ->> 'member' = 'eeeeeeee-0000-4000-8000-000000000001');
  trap jsonb := (select x from jsonb_array_elements(p -> 'rounds' -> 0 -> 'scores') x where x ->> 'member' = 'eeeeeeee-0000-4000-8000-000000000002');
begin
  perform tests.assert(d ->> 'role' = 'coach', 'coach role');
  perform tests.assert((select count(*) from jsonb_array_elements(d -> 'members')) = (select count(*) from public.club_members), 'coach sees the whole roster');
  perform tests.assert(d -> 'members' @> '[{"name": "Kaylee Sanders"}]' and d -> 'members' @> '[{"name": "Riley Garza"}]', 'every shooter shows by first and last name');
  perform tests.assert(jsonb_array_length(p -> 'rounds') = 2 and skeet ->> 'game_type' = 'skeet', 'both rounds, in order, with game types');
  perform tests.assert(jsonb_array_length(p -> 'attended') = 4, 'attendance lists everyone at the practice');
  perform tests.assert(k ->> 'results' = '101010', 'results string: one character per target in station order');
  perform tests.assert(k -> 'tags' = '{"1": "behind", "3": "over"}'::jsonb, 'miss tags by target position');
  perform tests.assert((k ->> 'malfunctions')::int = 1, 'gun problems are counted separately');
  perform tests.assert(trap ->> 'results' = '11011--------------------' and (trap ->> 'start_post')::int = 2 and (trap ->> 'yardage')::numeric = 20,
    'unscored targets show as -, with start post and yardage');
  perform tests.assert(jsonb_array_length(p -> 'rounds' -> 0 -> 'scores') = 1, 'shooters with no scores in a round are left out of it');
  perform tests.assert(p -> 'notes' ->> 'eeeeeeee-0000-4000-8000-000000000001' = 'Late on the low house double.', 'coach notes come through');
  perform tests.assert(skeet -> 'stations' -> 0 -> 'targets' -> 3 ->> 'house' = 'L', 'station target details come through');
end $$;
reset role;

select tests.login('dddddddd-0000-4000-8000-0000000000a1');
set role authenticated;
do $$
declare
  c jsonb := public.claim_club_access();
  d jsonb := public.members_practice_data();
begin
  perform tests.assert((c ->> 'shooters')::int = 2 and c -> 'roles' = '[]'::jsonb, 'parent A is linked to their two shooters, with no coach role');
  perform tests.assert(d ->> 'role' = 'parent', 'parent role');
  perform tests.assert((select array_agg(x ->> 'name' order by x ->> 'name') from jsonb_array_elements(d -> 'members') x) = '{"Kaylee Sanders","Wyatt Hale"}',
    'parent sees only their own shooters');
  perform tests.assert(not (d::text like '%eeeeeeee-0000-4000-8000-000000000002%'), 'nothing about other shooters, not even their ids');
  perform tests.assert((select count(*) from public.club_members) = 0 and (select count(*) from public.guardians) = 0,
    'parents cannot read the roster or contact emails directly');
  perform tests.assert((select count(*) from public.score_events) = 0, 'or the raw score log');
end $$;
select tests.expect_error($$insert into public.practice_notes (event_id, member_id, note) select v, 'eeeeeeee-0000-4000-8000-000000000001', 'hi' from ids where k = 'ev'$$,
  'row-level security');
reset role;

select tests.login('dddddddd-0000-4000-8000-0000000000a2');
set role authenticated;
do $$ begin perform public.claim_club_access(); end $$;
do $$
declare
  d jsonb := public.members_practice_data();
  rounds jsonb := (select x -> 'rounds' from jsonb_array_elements(d -> 'practices') x where x ->> 'name' = 'Saturday practice');
begin
  perform tests.assert(jsonb_array_length(d -> 'members') = 1, 'parent B sees one shooter');
  perform tests.assert(jsonb_array_length(rounds -> 0 -> 'scores') = 1 and jsonb_array_length(rounds -> 1 -> 'scores') = 0,
    'and only that shooter''s scores');
end $$;
reset role;

\echo '--- event volunteers and removed coaches'
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- Slayin' Clays scorer from database_test.sql
set role authenticated;
select tests.assert((select count(*) from public.events where kind = 'practice') = 0, 'event volunteers cannot see practices');
select tests.assert(public.members_practice_data() ->> 'role' is null, 'or members data');
reset role;

select tests.login('dddddddd-0000-4000-8000-0000000000b1');
set role authenticated;
select public.remove_org_member('0c000000-0000-4000-8000-000000000001', 'dddddddd-0000-4000-8000-0000000000c1');
reset role;
select tests.login('dddddddd-0000-4000-8000-0000000000c1');
set role authenticated;
select tests.assert(not public.is_admin((select v from ids where k = 'ev')) and not public.is_staff((select v from ids where k = 'ev')),
  'a coach removed from the club loses the practices they scored, too');
select tests.assert((select count(*) from public.club_members) = 0 and (select count(*) from public.score_events) = 0, 'and the roster and scores');
select tests.assert(public.claim_club_access() -> 'roles' = '[]'::jsonb, 'and signing in again does not bring it back');
select tests.assert(public.members_practice_data() ->> 'role' is null, 'and they no longer see members data');
reset role;

\echo '--- removing a group from a practice'
select tests.login('dddddddd-0000-4000-8000-0000000000b1');
set role authenticated;
do $$
declare pv uuid; q uuid; n int;
begin
  select ids.v into pv from ids where k = 'ev';
  select id into q from public.squads where event_id = pv order by number desc limit 1;
  select count(*) into n from public.squads where event_id = pv;
  delete from public.shooters where id in (select shooter_id from public.squad_members where squad_id = q) and event_id = pv;
  delete from public.squads where id = q;
  perform tests.assert((select count(*) from public.squads where event_id = pv) = n - 1, 'a coach removes a group from a practice');
  perform tests.assert(exists (select 1 from public.club_members), 'its shooters stay on the club roster');
end $$;
reset role;

\echo '--- club look'
select tests.login('dddddddd-0000-4000-8000-0000000000e1');
set role authenticated;
select tests.expect_error($$select public.set_org_look('0c000000-0000-4000-8000-000000000001', '{"theme":"timber"}')$$, 'Only owners');
reset role;
select tests.login('dddddddd-0000-4000-8000-0000000000b1');
set role authenticated;
select public.set_org_look('0c000000-0000-4000-8000-000000000001', '{"theme":"varsity","title":"Example Club"}');
select tests.expect_error($$select public.set_org_look('0c000000-0000-4000-8000-000000000001', '"varsity"')$$, 'couldn''t be saved');
select tests.assert(public.is_branding_folder_admin('0c000000-0000-4000-8000-000000000001/logo.png'), 'owners upload their club''s logo');
select tests.assert(not public.is_branding_folder_admin('0a000000-0000-4000-8000-000000000001/logo.png'), 'but not another organization''s');
reset role;
select set_config('request.jwt.claims', '', false);
set role anon;
select tests.assert(public.team_look(' Practice-Club ') = '{"name": "Practice Club", "slug": "practice-club", "branding": {"theme": "varsity", "title": "Example Club"}}'::jsonb,
  'anyone can see a club''s name and look by its address, and nothing else');
select tests.assert(public.team_look('no-such-club') is null, 'an unknown address shows nothing');
select tests.assert((select count(*) from public.organizations) = 0, 'the list of organizations itself stays private');
reset role;

\echo '--- archive, trash and delete'
select tests.login('dddddddd-0000-4000-8000-0000000000e1');
set role authenticated;
select tests.expect_error($$select public.archive_event((select v from ids where k = 'ev'))$$, 'Only the people who run this event');
select tests.expect_error($$select public.trash_event((select v from ids where k = 'ev'))$$, 'Only the people who run this event');
reset role;

select tests.login('dddddddd-0000-4000-8000-0000000000b1');
set role authenticated;
do $$
declare
  pv uuid := (select ids.v from ids where k = 'ev');
  sh uuid; sq uuid; st uuid; res jsonb; until timestamptz;
begin
  select m.shooter_id, m.squad_id into sh, sq from public.squad_members m join public.squads q on q.id = m.squad_id where q.event_id = pv limit 1;
  select id into st from public.stations where event_id = pv order by number limit 1;
  update public.events set status = 'live' where id = pv;

  perform public.archive_event(pv);
  perform tests.assert((select status = 'locked' and archived_at is not null from public.events where id = pv), 'archiving a live practice locks it');
  res := public.record_taps(jsonb_build_array(tests.ptap(sh, st, sq, 1, 'hit')));
  perform tests.assert(tests.statuses(res) = 'rejected' and res -> 0 ->> 'reason' like '%archived%', 'an archived practice refuses scores');
  perform tests.assert(exists (select 1 from jsonb_array_elements(public.members_practice_data() -> 'practices') x where x ->> 'id' = pv::text),
    'an archived practice still counts in season stats');

  perform public.unarchive_event(pv);
  perform tests.assert((select status = 'locked' and archived_at is null from public.events where id = pv), 'restoring from the archive keeps it locked');
  res := public.record_taps(jsonb_build_array(tests.ptap(sh, st, sq, 1, 'hit')));
  perform tests.assert(res -> 0 ->> 'reason' like '%locked%', 'a locked event refuses scores');

  until := public.trash_event(pv);
  perform tests.assert(until::date = (now() + interval '30 days')::date, 'Trash keeps it for 30 days');
  perform tests.assert(not exists (select 1 from jsonb_array_elements(public.members_practice_data() -> 'practices') x where x ->> 'id' = pv::text),
    'a practice in Trash drops out of season stats');
  perform public.restore_event(pv);
  perform tests.assert(exists (select 1 from jsonb_array_elements(public.members_practice_data() -> 'practices') x where x ->> 'id' = pv::text),
    'restoring it from Trash brings it back');
end $$;
select tests.expect_error($$select public.purge_event((select v from ids where k = 'ev'), 'Saturday practice')$$, 'Trash first');
select public.trash_event((select v from ids where k = 'ev'));
select tests.expect_error($$select public.purge_event((select v from ids where k = 'ev'), 'Sunday practice')$$, 'exactly as shown');
select public.purge_event((select v from ids where k = 'ev'), '  saturday   PRACTICE ');
select tests.assert(not exists (select 1 from public.events where id = (select v from ids where k = 'ev')), 'Delete forever removes the practice');
select tests.assert(not exists (select 1 from public.shooters where event_id = (select v from ids where k = 'ev')), 'and everything in it');
select tests.assert(exists (select 1 from public.club_members), 'the roster stays');
reset role;

-- Nightly cleanup: only what has been in Trash for more than 30 days.
insert into public.events (id, name, join_code, scorer_pin_hash, referee_pin_hash, deleted_at) values
  ('99999999-0000-4000-8000-000000000001', 'Old test', 'OLDTEST1', 'x', 'x', now() - interval '31 days'),
  ('99999999-0000-4000-8000-000000000002', 'Recent test', 'NEWTEST1', 'x', 'x', now() - interval '3 days');
select tests.assert(public.purge_expired_events() = 1, 'the nightly cleanup removes one event');
select tests.assert(not exists (select 1 from public.events where id = '99999999-0000-4000-8000-000000000001'), 'the one past 30 days');
select tests.assert(exists (select 1 from public.events where id = '99999999-0000-4000-8000-000000000002'), 'and keeps the recent one');
set role authenticated;
select tests.expect_error($$select public.purge_expired_events()$$, 'permission denied');
reset role;

\echo 'ALL PRACTICE TESTS PASSED'
