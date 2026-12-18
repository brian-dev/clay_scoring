-- Results feed: which events are in it, and when a rebuild is asked for. Uses a stand-in for
-- pg_net that records the calls. Runs after practice_test.sql (reuses tests.* helpers).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

create schema net;
create table net.calls (n int generated always as identity, body jsonb);
create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$
  insert into net.calls (body) values (body) returning n::bigint;
$$;
insert into private.settings (key, value) values ('standings_function_url', 'https://example.test/build') on conflict (key) do update set value = excluded.value;
-- What was asked for since the last look: "event", "feed", or nothing. (Each event build is let finish first.)
create function tests.asked() returns text language plpgsql as $$
declare v text;
begin
  select string_agg(k, ',' order by k) into v
  from (select distinct case when body ? 'org_id' then 'feed' when body ? 'purge' then 'purge' else 'event' end as k from net.calls) x;
  delete from net.calls;
  update public.standings_builds set building_since = null;
  return coalesce(v, 'nothing');
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('4c000000-0000-4000-8000-0000000000a1', 'org@feed.test', now()), ('4c000000-0000-4000-8000-0000000000b1', 'coach@feed.test', now());
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
insert into public.organizations (id, name, slug) values ('4a000000-0000-4000-8000-000000000001', 'Feed Club', 'feed-club');
insert into public.org_members (org_id, user_id, role, email) values
  ('4a000000-0000-4000-8000-000000000001', '4c000000-0000-4000-8000-0000000000a1', 'organizer', 'org@feed.test'),
  ('4a000000-0000-4000-8000-000000000001', '4c000000-0000-4000-8000-0000000000b1', 'coach', 'coach@feed.test');
create temp table f (k text primary key, v uuid);
grant all on f to authenticated;

\echo '--- in and out of the feed'
select tests.login('4c000000-0000-4000-8000-0000000000a1');
set role authenticated;
insert into f values ('ev', public.create_event('Feed Shoot', 'FEED27', '1111', '2222'));
select tests.assert(not (select publish_results from public.events where id = (select v from f)), 'a new event isn''t published');
reset role;
do $$ begin perform tests.asked(); end $$;

-- Each step as the organizer, then what it asked for.
create function tests.step(p_sql text) returns text language plpgsql as $$
begin
  perform tests.login('4c000000-0000-4000-8000-0000000000a1');
  set local role authenticated;
  execute format(p_sql, (select v from f where k = 'ev'));
  reset role;
  return tests.asked();
end $$;
do $$
begin
  perform tests.assert(tests.step('update public.events set status = ''locked'' where id = %L') = 'nothing', 'locking an event that isn''t published asks for nothing');
  perform tests.assert(tests.step('update public.events set status = ''live'' where id = %L') = 'nothing', 'nor does reopening it');
  perform tests.assert(tests.step('update public.events set publish_results = true where id = %L') = 'nothing', 'turning it on before the event is locked publishes nothing');
  perform tests.assert(tests.step('update public.events set status = ''locked'' where id = %L') = 'event', 'locking it rebuilds the event, which rewrites the feed');
  perform tests.assert(tests.step('update public.events set event_date = ''2027-05-01'', venue = ''The ranch'' where id = %L') = 'event', 'so does fixing its date or venue');
  perform tests.assert(tests.step('update public.events set squad_size = 5 where id = %L') = 'nothing', 'but not a change the feed doesn''t show');
  perform tests.assert(tests.step('update public.events set publish_results = false where id = %L') = 'feed', 'turning it off rewrites the feed without it');
  perform tests.assert(tests.step('update public.events set publish_results = true where id = %L') = 'event', 'turning it on when locked publishes it');
  perform tests.assert(tests.step('update public.events set status = ''live'' where id = %L') = 'feed', 'reopening the event takes it out');
  perform tests.assert(tests.step('select public.archive_event(%L)') = 'event', 'archiving locks it, so it goes in');
  perform tests.assert(tests.step('select public.trash_event(%L)') = 'event,feed', 'Trash removes its files and takes it out');
  perform tests.assert(tests.step('select public.restore_event(%L)') = 'event', 'restoring from Trash brings it back');
end $$;

\echo '--- who can change it, and practices'
select tests.login('4c000000-0000-4000-8000-0000000000b1');
set role authenticated;
update public.events set publish_results = false where id = (select v from f);
reset role;
select tests.assert((select publish_results from public.events where id = (select v from f)), 'a coach can''t change an event''s setting');
select tests.login('4c000000-0000-4000-8000-0000000000b1');
set role authenticated;
insert into f values ('prac', public.create_practice('2027-01-09', 'Practice', null, '{}'));
update public.events set publish_results = true, status = 'locked' where id = (select v from f where k = 'prac');
reset role;
select tests.assert(tests.asked() = 'nothing', 'a practice is never in the feed');

update public.organizations set name = 'Feed Club 2' where slug = 'feed-club';
select tests.assert(tests.asked() = 'feed', 'renaming the club updates its feed');
update public.organizations set name = 'Practice Club 2' where slug = 'practice-club';
select tests.assert(tests.asked() = 'nothing', 'a club with nothing published has no feed to update');
update public.organizations set name = 'Practice Club' where slug = 'practice-club';
select tests.login('4c000000-0000-4000-8000-0000000000a1');
set role authenticated;
select tests.expect_error($$select public.request_results_feed('4a000000-0000-4000-8000-000000000001')$$, 'permission denied');
reset role;

drop schema net cascade;
delete from private.settings where key = 'standings_function_url';
\echo 'ALL RESULTS FEED TESTS PASSED'
