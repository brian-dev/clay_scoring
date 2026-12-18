-- Picking and changing an event's games, the first one included. Runs last (reuses tests.* helpers).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

insert into auth.users (id, email, email_confirmed_at) values ('8c000000-0000-4000-8000-0000000000a1', 'org@pick.test', now()), ('8c000000-0000-4000-8000-0000000000a2', 'other@pick.test', now());
insert into public.adult_confirmations (user_id) select id from auth.users on conflict do nothing;
insert into public.organizations (id, name, slug) values ('8a000000-0000-4000-8000-000000000001', 'Pick Club', 'pick-club');
insert into public.org_members (org_id, user_id, role, email) values ('8a000000-0000-4000-8000-000000000001', '8c000000-0000-4000-8000-0000000000a1', 'organizer', 'org@pick.test');
create temp table k (k text primary key, v text);
grant all on k to authenticated;
create function tests.k(p text) returns uuid language sql as $$ select v::uuid from k where k = p $$;
create function tests.layout(p_turn text, p_stations int) returns jsonb language sql as $$
  select jsonb_build_object('turn_order', p_turn, 'stations', (select jsonb_agg(jsonb_build_object('name', 'S' || n, 'presentations',
    '[{"ord":1,"kind":"single","target_count":1},{"ord":2,"kind":"true_pair","target_count":2}]'::jsonb, 'targets', '[{"label":"a"},{"label":"b"},{"label":"c"}]'::jsonb) order by n) from generate_series(1, p_stations) n));
$$;
create function tests.games() returns text language sql as $$
  select string_agg(c.name || ':' || coalesce(c.game_type::text, 'own') || ':' || c.one_scorer || ':' || coalesce((select string_agg(s.number::text, ',' order by s.number) from public.stations s where s.course_id = c.id), '-'), ' ' order by c.sort_order)
  from public.courses c where c.event_id = tests.k('ev');
$$;

\echo '--- the first game can be picked'
select tests.login('8c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into k values ('ev', public.create_event('Pick Shoot', 'PICK27', '1111', '2222')::text);
insert into k select 'first', id::text from public.courses where event_id = tests.k('ev');
select public.set_event_game(tests.k('first'), '5-Stand', 'five_stand', tests.layout('squad-rotation', 5));
select tests.assert(tests.games() = '5-Stand:five_stand:true:1,2,3,4,5', 'a new event''s first game becomes 5-Stand, with one scorer like any other');
insert into k values ('second', public.add_event_game(tests.k('ev'), 'Trap', 'trap_singles', tests.layout('squad-rotation', 2))::text);

\echo '--- and changed'
select public.set_event_game(tests.k('first'), 'Skeet', 'skeet', tests.layout('one-at-a-time', 3));
select tests.assert(tests.games() = 'Skeet:skeet:false:1,2,3 Trap:trap_singles:false:4,5', 'the stations are replaced, and the next game''s numbers follow on');
select tests.assert((select id from public.courses where event_id = tests.k('ev') and name = 'Skeet') = tests.k('first') and (select count(*) from public.presentations p join public.stations s on s.id = p.station_id where s.course_id = tests.k('first')) = 6, 'it is still the same game, with its new presentations');
select public.set_event_game(tests.k('first'), 'My course');
select tests.assert(tests.games() = 'My course:own:false:1,2,3 Trap:trap_singles:false:4,5', 'it can go back to your own stations, keeping them');
select tests.assert((select bool_and(target_meta = '[]') from public.stations where course_id = tests.k('first')), 'without the old game''s labels');
select public.set_event_game(tests.k('second'), 'Compak', 'compak', tests.layout('squad-rotation', 5));
select tests.assert(tests.games() = 'My course:own:false:1,2,3 Compak:compak:true:4,5,6,7,8', 'later games can be changed too');
select tests.expect_error($$select public.set_event_game(tests.k('first'), ' ', 'skeet', tests.layout('one-at-a-time', 1))$$, 'Give the game a name');
select tests.expect_error($$select public.set_event_game(tests.k('first'), 'Skeet', 'skeet', '{"stations": []}')$$, 'at least one station');
select tests.assert(tests.games() = 'My course:own:false:1,2,3 Compak:compak:true:4,5,6,7,8', 'a refused change leaves everything as it was');

\echo '--- not once it has scores, and only by organizers'
insert into public.shooters (event_id, first_name, last_name) values (tests.k('ev'), 'Al', 'One');
insert into public.squads (event_id, number) values (tests.k('ev'), 1);
insert into public.squad_members (squad_id, shooter_id, shoot_order) select q.id, s.id, 1 from public.squads q, public.shooters s where q.event_id = tests.k('ev') and s.event_id = tests.k('ev');
select tests.assert(public.record_taps(jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'shooter_id', (select id from public.shooters where event_id = tests.k('ev')),
  'station_id', (select id from public.stations where event_id = tests.k('ev') and number = 1), 'squad_id', (select id from public.squads where event_id = tests.k('ev')),
  'target_no', 1, 'result', 'hit', 'kind', 'official', 'device_ts', now()))) -> 0 ->> 'status' = 'ok', 'one target scored on the first game');
select tests.expect_error($$select public.set_event_game(tests.k('first'), 'Skeet', 'skeet', tests.layout('one-at-a-time', 1))$$, 'already has scores');
select public.set_event_game(tests.k('second'), 'Trap', 'trap_singles', tests.layout('squad-rotation', 2));
select tests.assert(tests.games() = 'My course:own:false:1,2,3 Trap:trap_singles:false:4,5', 'a game without scores can still change');
reset role;
select tests.login('8c000000-0000-4000-8000-0000000000a2');
set role authenticated;
select tests.expect_error($$select public.set_event_game(tests.k('second'), 'Skeet', 'skeet', tests.layout('one-at-a-time', 1))$$, 'Only the event''s organizers');
reset role;
\echo 'ALL PICK A GAME TESTS PASSED'
