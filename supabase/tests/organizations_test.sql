-- Organizations and invite-only access. Runs after database_test.sql (reuses tests.* helpers).
\set ON_ERROR_STOP on
\set QUIET on
\pset tuples_only on
\pset format unaligned

\echo '--- the Birdline admin invites a new organization'
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('0b000000-0000-4000-8000-0000000000a1', 'admin@birdline.test', now(), '{"full_name": "Bird Admin"}'),
  ('0b000000-0000-4000-8000-0000000000b1', 'owner@club.test', now(), '{"name": "Olive Owner"}'),
  ('0b000000-0000-4000-8000-0000000000b2', 'org@club.test', now(), '{}'),
  ('0b000000-0000-4000-8000-0000000000b3', 'coach@club.test', now(), '{}'),
  ('0b000000-0000-4000-8000-0000000000b4', 'unverified@club.test', null, '{}');
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
insert into public.platform_admins (user_id) values ('0b000000-0000-4000-8000-0000000000a1');
create temp table ids (k text primary key, v uuid);
grant all on ids to authenticated, anon;

select tests.login('0b000000-0000-4000-8000-0000000000b1', false);
set role authenticated;
select tests.expect_error($$select public.create_invite(null, 'x@y.test', 'owner', 'My Club')$$, 'Only the Birdline admin');
select tests.assert((public.my_account() ->> 'platform_admin')::boolean = false, 'a regular account is not the Birdline admin');
select tests.assert(jsonb_array_length(public.my_account() -> 'orgs') = 0, 'a new account has no organizations');
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000a1', false);
set role authenticated;
do $$
declare i uuid;
begin
  perform tests.assert((public.my_account() ->> 'platform_admin')::boolean, 'the Birdline admin is recognized');
  i := public.create_invite(null, ' Owner@Club.test ', 'organizer', 'Cedar Creek  Gun Club');
  perform tests.assert(public.create_invite(null, 'owner@club.test', 'owner', 'cedar creek gun club') = i, 'inviting again reuses the invite');
  insert into ids values ('newinv', i);
  perform tests.expect_error($q$select public.create_invite(null, 'not-an-email', 'owner', 'X Club')$q$, 'valid email');
  perform tests.expect_error($q$select public.create_invite(null, 'a@b.test', 'owner', 'X')$q$, '2 to 60');
end $$;
reset role;

\echo '--- accepting'
select tests.login('0b000000-0000-4000-8000-0000000000b2', false);
set role authenticated;
select tests.expect_error(format('select public.accept_invite(%L)', (select v from ids where k = 'newinv')), 'different email');
select tests.assert(jsonb_array_length(public.my_account() -> 'invites') = 0, 'nobody else sees the invite');
reset role;
set role anon;
select tests.assert(public.invite_info((select v from ids where k = 'newinv')) ->> 'org_name' = 'Cedar Creek Gun Club', 'the invite link shows the organization');
select tests.assert(public.invite_info((select v from ids where k = 'newinv'))::text not like '%@%', 'the invite link shows no email address');
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000b1', false);
set role authenticated;
do $$
declare o uuid; acct jsonb := public.my_account();
begin
  perform tests.assert(jsonb_array_length(acct -> 'invites') = 1 and acct -> 'invites' -> 0 ->> 'role' = 'owner', 'the invitee sees the invite (new organizations always start with an owner)');
  o := public.accept_invite((select v from ids where k = 'newinv'));
  insert into ids values ('org', o);
  perform tests.assert((public.org_details(o) ->> 'slug') = 'cedar-creek-gun-club', 'the organization gets a web-safe short name');
  perform tests.assert((public.org_details(o) ->> 'my_role') = 'owner', 'the invitee owns it');
  perform tests.assert((public.org_details(o) -> 'members' -> 0 ->> 'name') = 'Olive Owner', 'members show their name');
  perform tests.expect_error(format('select public.accept_invite(%L)', (select v from ids where k = 'newinv')), 'already used');
  perform tests.assert(jsonb_array_length(public.my_account() -> 'invites') = 0, 'used invites disappear');

  -- Owners invite organizers and coaches.
  insert into ids values ('orginv', public.create_invite(o, 'org@club.test', 'organizer'));
  insert into ids values ('coachinv', public.create_invite(o, 'coach@club.test', 'coach'));
  insert into ids values ('unvinv', public.create_invite(o, 'unverified@club.test', 'coach'));
  perform tests.expect_error(format('select public.create_invite(%L, %L, %L)', o, 'owner@club.test', 'coach'), 'already a member');
  perform tests.assert(jsonb_array_length(public.org_details(o) -> 'invites') = 3, 'owners see pending invites');
end $$;
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000b4', false);
set role authenticated;
select tests.expect_error(format('select public.accept_invite(%L)', (select v from ids where k = 'unvinv')), 'different email');
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000b2', false);
set role authenticated;
do $$
declare o uuid := (select v from ids where k = 'org'); e uuid;
begin
  perform public.accept_invite((select v from ids where k = 'orginv'));
  -- Organizers create events and invite coaches, but not owners.
  e := public.create_event('Fall Classic', 'fall26', '1234', '5678');
  perform tests.assert((select org_id from public.events where id = e) = o, 'one organization: events go to it');
  insert into ids values ('event', e);
  perform tests.expect_error(format('select public.create_invite(%L, %L, %L)', o, 'boss@club.test', 'owner'), 'Only owners can invite owners');
  perform public.create_invite(o, 'helper@club.test', 'coach');
  perform tests.expect_error(format('select public.set_org_member_role(%L, %L, %L)', o, '0b000000-0000-4000-8000-0000000000b2', 'owner'), 'Only owners');
end $$;
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000b1', false);
set role authenticated;
do $$
declare o uuid := (select v from ids where k = 'org'); e uuid := (select v from ids where k = 'event');
begin
  perform tests.assert(public.is_admin(e), 'owners manage every event of their organization');
  perform tests.assert(jsonb_array_length(public.my_events()) = 1, 'my events lists the organization''s events');
  perform tests.expect_error(format('select public.remove_org_member(%L, %L)', o, '0b000000-0000-4000-8000-0000000000b1'), 'needs an owner');
  perform tests.expect_error(format('select public.set_org_member_role(%L, %L, %L)', o, '0b000000-0000-4000-8000-0000000000b1', 'coach'), 'needs an owner');
  perform public.rename_organization(o, 'Cedar Creek Clays');
  perform public.set_org_member_role(o, '0b000000-0000-4000-8000-0000000000b2', 'owner');
  perform public.set_org_member_role(o, '0b000000-0000-4000-8000-0000000000b1', 'organizer');
  perform tests.expect_error(format('select public.rename_organization(%L, %L)', o, 'Nope'), 'Only owners');
end $$;
reset role;

\echo '--- coaches and outsiders'
select tests.login('0b000000-0000-4000-8000-0000000000b3', false);
set role authenticated;
do $$
declare o uuid := (select v from ids where k = 'org'); e uuid := (select v from ids where k = 'event');
begin
  perform public.accept_invite((select v from ids where k = 'coachinv'));
  perform tests.assert(not public.is_admin(e), 'coaches don''t manage events');
  perform tests.expect_error($q$select public.create_event('Mine', 'mine1', '1234', '5678')$q$, 'invite only');
  perform tests.expect_error(format('select public.create_invite(%L, %L, %L)', o, 'friend@club.test', 'coach'), 'only owners and organizers');
  perform tests.assert(jsonb_array_length(public.org_details(o) -> 'invites') = 0, 'coaches don''t see invites');
  perform public.remove_org_member(o, '0b000000-0000-4000-8000-0000000000b3');  -- leave
  perform tests.expect_error(format('select public.org_details(%L)', o), 'not a member');
end $$;
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000a1', false);
set role authenticated;
select tests.assert((public.org_details((select v from ids where k = 'org')) ->> 'name') = 'Cedar Creek Clays', 'the Birdline admin can look at any organization');
select tests.assert(not public.is_admin((select v from ids where k = 'event')), 'but doesn''t manage its events');
select tests.assert(jsonb_array_length(public.admin_overview() -> 'orgs') >= 2, 'the admin overview lists organizations');
reset role;
select tests.login('0b000000-0000-4000-8000-0000000000b2', false);
set role authenticated;
select tests.expect_error($$select public.admin_overview()$$, 'Only the Birdline admin');
reset role;

\echo '--- Poth Shooting Sports'
select tests.assert((select count(*) from public.organizations where legacy_club and slug = 'poth') = 1, 'Poth is the club organization');
-- A coach invited to Poth through the organization gets coach-app access.
insert into public.org_members (org_id, user_id, role, email)
select id, '0b000000-0000-4000-8000-0000000000b3', 'coach', 'coach@club.test' from public.organizations where legacy_club;
select tests.login('0b000000-0000-4000-8000-0000000000b3', false);
set role authenticated;
select tests.assert(public.claim_club_access() -> 'roles' = '["coach"]', 'a Poth coach from the organization has coach access');
select tests.assert(public.is_coach(), 'and counts as a coach');
reset role;

\echo '--- suspending and deleting accounts'
insert into auth.users (id, email, email_confirmed_at) values
  ('0b000000-0000-4000-8000-0000000000c1', 'solo@club.test', now()),
  ('0b000000-0000-4000-8000-0000000000c2', 'leaver@club.test', now());
insert into public.adult_confirmations (user_id) select id from auth.users where not coalesce(is_anonymous, false) on conflict do nothing;
select tests.login('0b000000-0000-4000-8000-0000000000a1', false);
set role authenticated;
do $$
declare solo uuid; o uuid := (select v from ids where k = 'org');
begin
  insert into ids values ('soloinv', public.create_invite(null, 'solo@club.test', 'owner', 'Solo Club'));
  perform tests.assert(jsonb_array_length(public.admin_accounts()) >= 5, 'the admin lists accounts');
  perform tests.assert((select (a ->> 'me')::boolean from jsonb_array_elements(public.admin_accounts()) a where a ->> 'email' = 'admin@birdline.test'), 'and marks their own');
  perform tests.expect_error($q$select public.admin_set_account_suspended('0b000000-0000-4000-8000-0000000000a1', true)$q$, 'your own account');
  -- Suspend the organization's owner: they lose access at once.
  perform public.admin_set_account_suspended('0b000000-0000-4000-8000-0000000000b2', true);
  perform tests.assert((select (a ->> 'suspended')::boolean from jsonb_array_elements(public.admin_accounts()) a where a ->> 'email' = 'org@club.test'), 'suspended shows in the list');
  perform public.admin_set_org_suspended(o, true);
end $$;
reset role;

select tests.login('0b000000-0000-4000-8000-0000000000b2', false);
set role authenticated;
select tests.assert(not public.is_admin((select v from ids where k = 'event')), 'a suspended account manages nothing');
reset role;
select tests.login('0b000000-0000-4000-8000-0000000000b1', false);  -- organizer in the suspended org
set role authenticated;
select tests.assert(not public.is_admin((select v from ids where k = 'event')), 'nobody manages a suspended organization''s events');
reset role;
select tests.login('0b000000-0000-4000-8000-0000000000a1', false);
set role authenticated;
select public.admin_set_account_suspended('0b000000-0000-4000-8000-0000000000b2', false);
select public.admin_set_org_suspended((select v from ids where k = 'org'), false);
reset role;
select tests.login('0b000000-0000-4000-8000-0000000000b2', false);
set role authenticated;
select tests.assert(public.is_admin((select v from ids where k = 'event')), 'lifting both restores access');
-- The only owner of an organization with events and people can't delete their account.
select tests.assert(jsonb_array_length(public.account_delete_blockers()) = 1, 'the blocker is shown in advance');
select tests.expect_error($$select public.delete_my_account()$$, 'only owner of Cedar Creek Clays');
reset role;

-- A solo owner with no events: the account and the empty organization go together.
select tests.login('0b000000-0000-4000-8000-0000000000c1', false);
set role authenticated;
select public.accept_invite((select v from ids where k = 'soloinv'));
select tests.assert(jsonb_array_length(public.account_delete_blockers()) = 0, 'nothing blocks a solo owner with no events');
select public.delete_my_account();
reset role;
select tests.assert(not exists (select 1 from auth.users where email = 'solo@club.test'), 'the account is gone');
select tests.assert(not exists (select 1 from public.organizations where name = 'Solo Club'), 'and its empty organization');

-- An organizer leaving Birdline: memberships and roles go; the event stays.
insert into public.org_members (org_id, user_id, role, email) values ((select v from ids where k = 'org'), '0b000000-0000-4000-8000-0000000000c2', 'organizer', 'leaver@club.test');
insert into public.staff (event_id, user_id, role, display_name) values ((select v from ids where k = 'event'), '0b000000-0000-4000-8000-0000000000c2', 'admin', 'Leaver');
select tests.login('0b000000-0000-4000-8000-0000000000c2', false);
set role authenticated;
select public.delete_my_account();
reset role;
select tests.assert(not exists (select 1 from public.org_members where user_id = '0b000000-0000-4000-8000-0000000000c2')
                    and not exists (select 1 from public.staff where user_id = '0b000000-0000-4000-8000-0000000000c2'), 'memberships and event roles are removed');
select tests.assert(exists (select 1 from public.events where id = (select v from ids where k = 'event')), 'the organization''s event stays');

-- The only Birdline admin can't delete their account.
select tests.login('0b000000-0000-4000-8000-0000000000a1', false);
set role authenticated;
select tests.expect_error($$select public.delete_my_account()$$, 'only Birdline admin');
select tests.expect_error($$select public.admin_set_org_suspended('00000000-0000-4000-8000-000000000000', true)$$, 'no longer exists');
reset role;
select tests.login('0b000000-0000-4000-8000-0000000000b1', false);
set role authenticated;
select tests.expect_error($$select public.admin_accounts()$$, 'Only the Birdline admin');
reset role;

\echo '--- accounts are for adults (18 or older)'
insert into auth.users (id, email, email_confirmed_at) values ('0b000000-0000-4000-8000-0000000000d1', 'newbie@club.test', now());
-- Already an organizer of an organization and invited to the club board (as if set up before this rule).
insert into public.org_members (org_id, user_id, role, email)
  select org_id, '0b000000-0000-4000-8000-0000000000d1', 'organizer', 'newbie@club.test' from public.events where id = (select v from ids where k = 'event');
insert into public.club_invites (email, role) values ('newbie@club.test', 'board') on conflict do nothing;
select tests.login('0b000000-0000-4000-8000-0000000000d1', false);
set role authenticated;
do $$
begin
  perform tests.assert((public.my_account() ->> 'adult')::boolean = false, 'a new account has not confirmed it is an adult');
  perform tests.assert(not public.has_role((select v from ids where k = 'event'), array['admin']::public.staff_role[]), 'an unconfirmed organizer has no event access');
  perform tests.assert((public.claim_club_access() ->> 'adult')::boolean = false and jsonb_array_length(public.claim_club_access() -> 'roles') = 0, 'club access is not linked before the confirmation');
  perform tests.expect_error($q$select public.accept_invite('00000000-0000-4000-8000-000000000000')$q$, '18 or older');
  perform tests.expect_error($q$select public.create_event('Kid Shoot', 'KIDSHOOT', '1111', '2222', '', null)$q$, 'invite only');
  perform public.confirm_adult();
  perform public.confirm_adult();
  perform tests.assert((public.my_account() ->> 'adult')::boolean, 'confirmed');
  perform tests.assert(public.has_role((select v from ids where k = 'event'), array['admin']::public.staff_role[]), 'after confirming, the organizer role works');
  perform tests.assert(public.claim_club_access() -> 'roles' ? 'board', 'after confirming, club roles link');
end $$;
reset role;
select tests.login(null, true);
set role authenticated;
select tests.expect_error($$select public.confirm_adult()$$, 'Sign in first');
reset role;
-- Someone under 18 deletes the account.
insert into auth.users (id, email, email_confirmed_at) values ('0b000000-0000-4000-8000-0000000000d2', 'teen@club.test', now());
select tests.login('0b000000-0000-4000-8000-0000000000d2', false);
set role authenticated;
select public.delete_my_account();
reset role;
select tests.assert(not exists (select 1 from auth.users where id = '0b000000-0000-4000-8000-0000000000d2'), 'an unconfirmed account can delete itself');

\echo 'ALL ORGANIZATION TESTS PASSED'
