-- Side games: setup, entries, tries, money privacy, elimination rounds, practice stats.
-- Runs after database_test.sql and practice_test.sql (reuses their tests.* helpers and people).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

-- Peek at rows the signed-in user can't read (tables have no policies).
create function tests.rp(p_round uuid, p_player uuid) returns public.side_game_round_players
  language sql security definer as $$ select * from public.side_game_round_players where round_id = p_round and player_id = p_player $$;
create function tests.round_status(p_round uuid) returns text
  language sql security definer as $$ select status from public.side_game_rounds where id = p_round $$;
grant execute on all functions in schema tests to anon, authenticated;

\echo '--- side games at an event'
create temp table sg (k text primary key, v uuid);
grant all on sg to authenticated, anon;

-- Make the TEST01 organizer an organizer of SLAYIN too (its seed scorer is used below).
insert into public.staff (event_id, user_id, role, display_name)
values ('00000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-0000000000ad', 'admin', 'Organizer')
on conflict do nothing;
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare
  ev uuid := '00000000-0000-4000-8000-000000000001';
  fl uuid; lb uuid; ko uuid; ray uuid; walk uuid; grp uuid; again uuid; st jsonb;
begin
  fl := public.save_side_game(ev, null, '{"name": "Flurry", "kind": "count", "preset": "flurry", "entry_type": "either", "targets": 25}');
  lb := public.save_side_game(ev, null, '{"name": "Long Bird", "kind": "distance", "preset": "long_bird"}');
  ko := public.save_side_game(ev, null, '{"name": "Knockout", "kind": "elimination", "preset": "knockout", "strikes": 1}');
  insert into sg values ('fl', fl), ('lb', lb), ('ko', ko);
  perform tests.expect_error(format($f$select public.save_side_game(%L, null, '{"name": "flurry", "kind": "count"}')$f$, ev), 'already a side game called');
  perform tests.expect_error(format($f$select public.save_side_game(%L, null, '{"name": "  ", "kind": "count"}')$f$, ev), 'Give the game a name');

  -- Registered shooter, walk-up, and a group.
  ray := public.add_side_player(fl, jsonb_build_object('shooter_id', '00000000-0000-4000-8000-000000000101'));
  again := public.add_side_player(fl, jsonb_build_object('first_name', 'ray', 'last_name', 'DELGADO'));
  perform tests.assert(again = ray, 'typing a registered shooter''s name finds the same player');
  walk := public.add_side_player(fl, '{"first_name": " Uncle ", "last_name": "Bob"}');
  perform tests.assert(public.add_side_player(fl, '{"first_name": "uncle", "last_name": "bob"}') = walk, 'a walk-up entering again is the same player');
  grp := public.add_side_player(fl, '{"group_name": "Booster Moms", "members": ["Ann", " ", "Beth"]}');
  perform tests.assert((select p -> 'members' from jsonb_array_elements(public.side_games_state(ev) -> 'games' -> 0 -> 'players') p where p ->> 'id' = grp::text) = '["Ann", "Beth"]',
    'group members are kept, blanks dropped');
  insert into sg values ('ray', ray), ('walk', walk), ('grp', grp);

  -- Tries: best counts; too many targets refused.
  perform public.record_side_try(fl, ray, 18);
  perform public.record_side_try(fl, ray, 21);
  perform public.record_side_try(fl, ray, 15);
  perform public.record_side_try(fl, grp, 23);
  perform tests.expect_error(format('select public.record_side_try(%L, %L, 26)', fl, walk), 'throws 25 targets');
  perform tests.expect_error(format('select public.record_side_try(%L, %L, 2.5)', fl, walk), 'how many targets');
  perform public.record_side_payment(fl, ray, 5, 'cash');
  perform public.record_side_payment(fl, ray, 5, 'card', 'second try');

  -- Long bird: farthest break; a lost bird is null.
  perform public.record_side_try(lb, public.add_side_player(lb, '{"first_name": "Uncle", "last_name": "Bob"}'), 62);
  perform public.record_side_try(lb, public.add_side_player(lb, '{"first_name": "Uncle", "last_name": "Bob"}'), null);
  perform tests.expect_error(format('select public.record_side_try(%L, %L, 0)', lb, public.add_side_player(lb, '{"first_name": "Uncle", "last_name": "Bob"}')), 'distance in yards');
  perform tests.expect_error(format($f$select public.add_side_player(%L, '{"group_name": "Crew"}')$f$, lb), 'individuals only');

  st := public.side_games_state(ev);
  perform tests.assert((st ->> 'organizer')::boolean, 'the organizer sees organizer data');
  perform tests.assert((select (p ->> 'best')::numeric = 21 and (p ->> 'tries')::int = 3 and (p ->> 'paid')::numeric = 10
                        from jsonb_array_elements(st -> 'games' -> 0 -> 'players') p where p ->> 'id' = ray::text),
    'organizers see best score, tries and money');
  perform tests.assert((select (p ->> 'best')::numeric from jsonb_array_elements(st -> 'games' -> 1 -> 'players') p) = 62, 'long bird best is the farthest break');
end $$;
reset role;

-- A scorer can run side games but never sees money or tries.
select tests.login('bbbbbbbb-0000-4000-8000-000000000001', true);  -- scorer on SLAYIN
set role authenticated;
do $$
declare
  st jsonb := public.side_games_state('00000000-0000-4000-8000-000000000001');
begin
  perform tests.assert(not (st ->> 'organizer')::boolean, 'a scorer is not an organizer');
  perform tests.assert(st::text not like '%"paid"%' and st::text not like '%"tries"%' and st::text not like '%payments%' and st::text not like '%try_log%',
    'scorers never get money or try counts');
  perform tests.assert(st::text like '%"best": 21%', 'but do see best scores');
  perform public.record_side_try((select v from sg where k = 'fl'), (select v from sg where k = 'walk'), 12);
  perform public.record_side_payment((select v from sg where k = 'fl'), (select v from sg where k = 'walk'), 5, 'cash');
  perform tests.expect_error(format('select public.delete_side_game(%L)', (select v from sg where k = 'fl')), 'Only the people who run this event');
  perform tests.expect_error(format($f$select public.save_side_game(%L, null, '{"name": "Mine", "kind": "count"}')$f$, '00000000-0000-4000-8000-000000000001'), 'Only the people who run this event');
  perform tests.assert((select count(*) from public.side_game_payments) = 0 and (select count(*) from public.side_game_tries) = 0
                       and (select count(*) from public.side_games) = 0, 'the tables can''t be read directly');
end $$;
reset role;

-- Nobody else can see side games, and the public board data never includes money or tries.
select tests.login('bbbbbbbb-0000-4000-8000-0000000000f2', true);
set role authenticated;
select tests.expect_error($$select public.side_games_state('00000000-0000-4000-8000-000000000001')$$, 'Only the people running this event');
reset role;
set role anon;
select tests.expect_error($$select public.side_games_board('00000000-0000-4000-8000-000000000001')$$, 'permission denied');
reset role;
select tests.assert(public.side_games_board('00000000-0000-4000-8000-000000000001')::text not like '%paid%'
                    and public.side_games_board('00000000-0000-4000-8000-000000000001')::text not like '%"tries"%',
  'the board data has no money or tries');

\echo '--- elimination rounds'
select tests.login('aaaaaaaa-0000-4000-8000-0000000000ad', false);
set role authenticated;
do $$
declare
  ko uuid := (select v from sg where k = 'ko');
  a uuid; b uuid; c uuid; r uuid; r2 uuid;
begin
  a := public.add_side_player(ko, '{"first_name": "Ann", "last_name": "A"}');
  b := public.add_side_player(ko, '{"first_name": "Ben", "last_name": "B"}');
  c := public.add_side_player(ko, '{"first_name": "Cal", "last_name": "C"}');
  perform tests.expect_error(format('select public.record_side_try(%L, %L, 3)', ko, a), 'played in rounds');
  perform tests.expect_error(format('select public.start_side_round(%L, array[%L]::uuid[])', ko, a), 'at least two players');
  r := public.start_side_round(ko, array[a, b, c]);
  perform tests.expect_error(format('select public.start_side_round(%L, array[%L, %L]::uuid[])', ko, a, b), 'already going');
  perform public.mark_side_round(r, b, 'strike');
  perform tests.assert((tests.rp(r, b)).out_order = 1, 'one strike and you''re out (knockout)');
  perform public.mark_side_round(r, a, 'strike');
  perform public.mark_side_round(r, r::uuid, 'undo');  -- player id is ignored for undo
  perform tests.assert(((tests.rp(r, a)).out_order is null and (tests.rp(r, a)).strikes = 0), 'undo takes back the last mark');
  perform tests.assert(tests.round_status(r) = 'running', 'still running');
  perform public.mark_side_round(r, a, 'strike');
  perform tests.assert(tests.round_status(r) = 'done', 'the round ends when one player is left');
  perform tests.expect_error(format('select public.mark_side_round(%L, %L, %L)', r, c, 'strike'), 'round is over');
  perform public.set_side_game_status(ko, 'closed');
  perform tests.expect_error(format('select public.start_side_round(%L, array[%L, %L]::uuid[])', ko, a, b), 'Knockout is closed');
  perform public.set_side_game_status(ko, 'open');

  -- Chips with one "dirty": two strikes to go out.
  perform public.save_side_game('00000000-0000-4000-8000-000000000001', ko, '{"name": "Knockout", "kind": "elimination", "strikes": 2}');
  r2 := public.start_side_round(ko, array[c, a]);
  perform public.mark_side_round(r2, a, 'strike');
  perform tests.assert(((tests.rp(r2, a)).out_order is null and (tests.rp(r2, a)).strikes = 1), 'with two strikes, one strike keeps you in');
  perform public.mark_side_round(r2, a, 'strike');
  perform tests.assert(tests.round_status(r2) = 'done', 'second strike: out, and the round is won');
  perform tests.expect_error(format($f$select public.save_side_game(%L, %L, '{"name": "Knockout", "kind": "count"}')$f$,
    '00000000-0000-4000-8000-000000000001', ko), 'kind of game can''t change');
  perform tests.expect_error(format('select public.delete_side_player(%L)', a), 'Delete the round first');
end $$;
reset role;

\echo '--- side games at practice'
select tests.login('dddddddd-0000-4000-8000-0000000000b1');  -- board member (the coach's access was removed earlier)
set role authenticated;
do $$
declare
  v uuid := public.create_practice('2026-12-19', 'Games practice', 'Poth range',
    array['eeeeeeee-0000-4000-8000-000000000001', 'eeeeeeee-0000-4000-8000-000000000002']::uuid[], 4);
  ch uuid; k uuid; m uuid; w uuid; r uuid; stats jsonb;
begin
  ch := public.save_side_game(v, null, '{"name": "Chips", "kind": "elimination", "preset": "chips"}');
  insert into sg values ('practice', v);
  k := public.add_side_player(ch, '{"first_name": "Kaylee", "last_name": "Sanders"}');
  m := public.add_side_player(ch, '{"first_name": "Mason", "last_name": "Bauer"}');
  w := public.add_side_player(ch, '{"first_name": "Visiting", "last_name": "Dad"}');
  r := public.start_side_round(ch, array[k, m, w]);
  perform public.mark_side_round(r, w, 'strike');
  perform public.mark_side_round(r, m, 'strike');
  r := public.start_side_round(ch, array[m, k]);
  perform public.mark_side_round(r, k, 'strike');
  r := public.start_side_round(ch, array[m, k]);  -- still running: not counted
  stats := public.side_game_member_stats();
  perform tests.assert((select (x ->> 'played')::int = 2 and (x ->> 'won')::int = 1 from jsonb_array_elements(stats) x
                        where x ->> 'member' = 'eeeeeeee-0000-4000-8000-000000000001'), 'Kaylee: 2 rounds played, 1 won');
  perform tests.assert((select (x ->> 'won')::int from jsonb_array_elements(stats) x where x ->> 'member' = 'eeeeeeee-0000-4000-8000-000000000002') = 1,
    'Mason: 1 won');
  perform tests.assert(jsonb_array_length(stats) = 2, 'walk-ups aren''t club members, so they aren''t in member stats');
end $$;
reset role;

select tests.login('dddddddd-0000-4000-8000-0000000000a2');  -- parent B (Mason only)
set role authenticated;
select tests.assert((select count(*) from jsonb_array_elements(public.side_game_member_stats()) x
                     where x ->> 'member' <> 'eeeeeeee-0000-4000-8000-000000000002') = 0
                    and jsonb_array_length(public.side_game_member_stats()) = 1, 'a parent sees only their own shooter''s side-game stats');
select tests.expect_error($$select public.side_games_state((select v from sg where k = 'practice'))$$, 'Only the people running');
reset role;

\echo 'ALL SIDE GAME TESTS PASSED'
