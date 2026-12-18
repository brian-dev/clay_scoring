-- 5-Stand rounds by one scorer, and the event pack phones keep for scoring with no signal.
-- Runs last (reuses tests.* helpers).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email, email_confirmed_at) values ('6c000000-0000-4000-8000-0000000000a1', 'org@line.test', now());
insert into auth.users (id, is_anonymous) values ('6c000000-0000-4000-8000-0000000000c1', true), ('6c000000-0000-4000-8000-0000000000c2', true), ('6c000000-0000-4000-8000-0000000000c3', true);
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
insert into public.organizations (id, name, slug) values ('6a000000-0000-4000-8000-000000000001', 'Line Club', 'line-club');
insert into public.org_members (org_id, user_id, role, email) values ('6a000000-0000-4000-8000-000000000001', '6c000000-0000-4000-8000-0000000000a1', 'organizer', 'org@line.test');
create temp table l (k text primary key, v text);
grant all on l to authenticated, anon;
create function tests.l(p text) returns uuid language sql as $$ select v::uuid from l where k = p $$;

\echo '--- setting up a 5-Stand game'
select tests.login('6c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into l values ('ev', public.create_event('Line Shoot', 'LINE27', '1111', '2222')::text);
insert into l values ('five', public.add_event_game(tests.l('ev'), '5-Stand', 'five_stand', jsonb_build_object('turnOrder', 'squad-rotation', 'stations',
  (select jsonb_agg(jsonb_build_object('name', 'Stand ' || n, 'presentations', '[{"ord":1,"kind":"single","target_count":1},{"ord":2,"kind":"report_pair","target_count":2}]'::jsonb,
    'targets', '[{"label":"Single 1"},{"label":"Pair 1 · 1st"},{"label":"Pair 1 · 2nd"}]'::jsonb) order by n) from generate_series(1, 3) n)))::text);
insert into l values ('trap', public.add_event_game(tests.l('ev'), 'Trap', 'trap_singles',
  '{"turnOrder":"squad-rotation","stations":[{"name":"Rotation 1","presentations":[{"ord":1,"kind":"single","target_count":1}],"targets":[{"label":"Shot 1"}]}]}')::text);
select tests.assert((select one_scorer and line_pick = 'any' and line_order = 'turns' and not reentry and counts_overall from public.courses where id = tests.l('five')), 'a new 5-Stand game starts with one scorer for the line');
select tests.assert(not (select one_scorer from public.courses where id = tests.l('trap')), 'trap doesn''t');
select tests.expect_error($$update public.courses set one_scorer = true where id = tests.l('trap')$$, 'Only 5-Stand and Compak');
insert into l select 'st' || row_number() over (order by number), id::text from public.stations where course_id = tests.l('five');
with s as (insert into public.shooters (event_id, first_name, last_name) select tests.l('ev'), 'Line', 'Shooter ' || n from generate_series(1, 4) n returning id, last_name)
insert into l select 'sh' || right(last_name, 1), id::text from s;
insert into l select 'code', public.volunteer_code(tests.l('ev'));
reset role;

select tests.login('6c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
select public.join_event_by_code((select v from l where k = 'code'), 'Pat') is not null;
reset role;

-- A round: shooter, start stand, marks for stands 1..3 ('---' until shot).
create function tests.round(p_id uuid, p_rev int, p_status text, p_lines jsonb, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', p_id, 'course_id', tests.l('five'), 'rev', p_rev, 'status', p_status, 'order', 'turns', 'started_at', now(), 'round', 1,
    'shooters', (select jsonb_agg(jsonb_build_object('id', tests.l(x ->> 0), 'stand', (x ->> 1)::int, 'left', coalesce((x ->> 5)::boolean, false), 'marks',
      jsonb_build_object(tests.l('st1')::text, x ->> 2, tests.l('st2')::text, x ->> 3, tests.l('st3')::text, x ->> 4))) from jsonb_array_elements(p_lines) x)) || p_extra;
$$;

\echo '--- the event pack: everything a phone needs with no signal'
select tests.login('6c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
do $$
declare p jsonb := public.event_pack(tests.l('ev'));
  t text := (select qr_token from public.stations where id = tests.l('st1'));
begin
  perform tests.assert(jsonb_array_length(p -> 'stations') = 4 and jsonb_array_length(p -> 'shooters') = 4, 'stations and shooters are in it');
  perform tests.assert((select x -> 'data' from jsonb_array_elements(p -> 'stations') x where x ->> 'token' = t)
                       = public.start_station_session(t, gen_random_uuid()), 'a station in the pack is the same as scanning it');
  perform tests.assert((p -> 'line_games' -> 0 ->> 'id')::uuid = tests.l('five') and jsonb_array_length(p -> 'line_games') = 1
                       and jsonb_array_length(p -> 'line_games' -> 0 -> 'stations') = 3, 'the 5-Stand game and its stands are in it');
  perform tests.assert(position('email' in p::text) = 0 and position('phone' in p::text) = 0, 'no contact details');
end $$;
reset role;
select tests.login('6c000000-0000-4000-8000-0000000000c2', true);
set role authenticated;
select tests.expect_error($$select public.event_pack(tests.l('ev'))$$, 'Join the event');
select tests.expect_error($$select public.save_line_round(tests.round('6d000000-0000-4000-8000-000000000001', 1, 'running', '[["sh1",1,"HMH","---","---"]]'))$$, 'Join the event');
select tests.assert((select count(*) from public.line_rounds) = 0, 'outsiders see no rounds');
reset role;

\echo '--- saving a round'
select tests.login('6c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
do $$
declare r jsonb; id uuid := '6d000000-0000-4000-8000-000000000001';
begin
  r := public.save_line_round(tests.round(id, 1, 'running', '[["sh1",1,"HMH","---","---"],["sh2",2,"---","HHH","---"]]'));
  perform tests.assert(r ->> 'status' = 'ok', 'after the first rotation');
  perform tests.assert(public.save_line_round(tests.round(id, 1, 'running', '[["sh1",1,"MMM","---","---"]]')) ->> 'status' = 'duplicate', 'sending it twice changes nothing');
  perform tests.assert((select count(*) from public.line_round_shooters where round_id = id) = 2, 'both shooters are kept');
  perform tests.expect_error(format('select public.save_line_round(%L)', tests.round(id, 2, 'final', '[["sh1",1,"HMH","HHH","---"]]')), 'still need a score');
  perform tests.expect_error(format('select public.save_line_round(%L)', tests.round(id, 2, 'running', '[["sh1",1,"HM","HHH","---"]]')), 'don''t match');
  perform tests.expect_error(format('select public.save_line_round(%L)', tests.round(id, 2, 'running', '[["sh1",4,"HMH","HHH","---"]]')), 'Stands run from 1 to 3');
  perform tests.expect_error(format('select public.save_line_round(%L)', tests.round(id, 2, 'running', '[["sh1",1,"HMH","HHH","---"],["sh2",1,"HMH","HHH","---"]]')), 'duplicate key|unique');
  perform tests.expect_error(format('select public.save_line_round(%L)', tests.round(id, 2, 'running', '[["sh1",1,"HMH","HHH","---"]]', '{"round":9}')), 'cleared by the organizer');
  r := public.save_line_round(tests.round(id, 5, 'final', '[["sh1",1,"HMH","HHH","HHM"],["sh2",2,"HHH","HHH","---",true]]'));
  perform tests.assert((select status = 'final' and rev = 5 from public.line_rounds where line_rounds.id = '6d000000-0000-4000-8000-000000000001'), 'confirmed, with one shooter who left early');
  perform tests.assert(public.save_line_round(tests.round(id, 3, 'running', '[["sh1",1,"MMM","MMM","---"]]')) ->> 'status' = 'duplicate', 'an older save arriving late is ignored');
  perform tests.expect_error(format('select public.save_line_round(%L)', tests.round(id, 6, 'final', '[["sh1",1,"HHH","HHH","HHH"]]')), 'already confirmed');
end $$;
select tests.expect_error($$insert into public.line_rounds (id, event_id, course_id, status, rev, shot_order, started_at) select gen_random_uuid(), event_id, course_id, 'final', 1, 'turns', now() from public.line_rounds$$, 'permission denied');
select tests.expect_error($$select * from public.line_round_log$$, 'permission denied');
select tests.assert((public.event_pack(tests.l('ev')) #>> array['line_games', '0', 'shot', tests.l('sh1')::text]) = '1', 'phones know who has shot');
reset role;

\echo '--- a referee fixes a confirmed round'
select tests.login('6c000000-0000-4000-8000-0000000000c3', true);
set role authenticated;
select public.join_event('LINE27', '2222', 'Ref Jo') is not null;
do $$
begin
  perform public.save_line_round(tests.round('6d000000-0000-4000-8000-000000000001', 6, 'final', '[["sh1",1,"HHH","HHH","HHM"],["sh2",2,"HHH","HHH","---",true]]', '{"reason":"Visible piece"}'));
  perform tests.assert((select marks ->> tests.l('st1')::text from public.line_round_shooters where shooter_id = tests.l('sh1')) = 'HHH', 'the score is fixed');
end $$;
reset role;
select tests.assert((select count(*) = 3 and bool_or(reason = 'Visible piece') from public.line_round_log), 'every version is kept, with the reason');

\echo '--- rounds count as scores'
select tests.login('6c000000-0000-4000-8000-0000000000a1');
set role authenticated;
select tests.expect_error($$select public.delete_event_game(tests.l('five'))$$, 'already has scores');
select tests.expect_error($$select public.delete_shooter(tests.l('sh1'))$$, 'Withdraw them instead');
select public.delete_shooter(tests.l('sh4'));
update public.courses set one_scorer = false where id = tests.l('five');
reset role;
select tests.login('6c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
select tests.expect_error($$select public.save_line_round(tests.round('6d000000-0000-4000-8000-000000000002', 1, 'running', '[["sh3",1,"HMH","---","---"]]'))$$, 'isn''t set up for one scorer');
reset role;
select tests.login('6c000000-0000-4000-8000-0000000000a1');
set role authenticated;
update public.courses set one_scorer = true where id = tests.l('five');
update public.events set status = 'locked' where id = tests.l('ev');
select tests.expect_error($$select public.save_line_round(tests.round('6d000000-0000-4000-8000-000000000001', 7, 'final', '[["sh1",1,"HHH","HHH","HHH"]]'))$$, 'locked');
update public.events set status = 'live' where id = tests.l('ev');
select tests.assert((public.clear_event_scores(tests.l('ev'), 'LINE27') ->> 'rounds')::int = 1, 'clearing scores clears rounds');
select tests.assert((select count(*) from public.line_rounds) = 0, 'and none are left');
reset role;
select tests.login('6c000000-0000-4000-8000-0000000000c1', true);
set role authenticated;
select tests.expect_error($$select public.save_line_round(tests.round('6d000000-0000-4000-8000-000000000001', 8, 'final', '[["sh1",1,"HHH","HHH","HHH"]]'))$$, 'cleared by the organizer');
select public.save_line_round(tests.round('6d000000-0000-4000-8000-000000000003', 1, 'final', '[["sh3",1,"HMH","HHH","HHH"]]', '{"round":2}')) is not null;
reset role;

\echo '--- deleting the whole event takes its rounds along'
delete from public.events where id = tests.l('ev');
select tests.assert((select count(*) from public.line_rounds) = 0 and (select count(*) from public.line_round_log) = 0, 'nothing is left behind');
\echo 'ALL 5-STAND AND EVENT PACK TESTS PASSED'
