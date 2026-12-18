-- Phase 3 (Dec 18, 2026): practices, roster and parents belong to an organization.
--
-- Before this, club_members, guardians and practices were one club's (Poth's), and "coach" or
-- "board" meant that club. Now every roster member and practice carries its organization, and
-- one list says who may do what: the organization's people (org_members).
--   owner      everything, including people and the club's look (what "board" was)
--   organizer  events and practices
--   coach      practices, roster, parents' emails
-- Parents are still linked by email on a shooter (guardians) and see only their own shooters,
-- one club at a time. Someone can belong to several clubs, with a different role in each.
--
-- The older single-club tables go away, after what they held has moved:
--   club_staff     -> org_members (board = owner, coach = coach)
--   club_invites   -> invites, for anyone who hasn't signed in yet
--   club_settings  -> organizations.branding

-- ---------------------------------------------------------------------------
-- Move Poth's data over
-- ---------------------------------------------------------------------------
alter table public.organizations
  add column branding jsonb not null default '{}'::jsonb
    constraint organizations_branding_shape check (jsonb_typeof(branding) = 'object' and pg_column_size(branding) <= 8192);

update public.organizations o set branding = s.branding from public.club_settings s where o.legacy_club;

alter table public.club_members add column org_id uuid references public.organizations on delete cascade;
update public.club_members set org_id = (select id from public.organizations where legacy_club);
alter table public.club_members alter column org_id set not null;
create index club_members_org_idx on public.club_members (org_id);

update public.events set org_id = (select id from public.organizations where legacy_club)
where kind = 'practice' and org_id is null;
drop trigger events_practice_org on public.events;
drop function public.practice_org();
alter table public.events add constraint events_practice_has_org check (kind <> 'practice' or org_id is not null);

insert into public.org_members (org_id, user_id, role, email)
select o.id, s.user_id, case when bool_or(s.role = 'board') then 'owner'::public.org_role else 'coach'::public.org_role end, max(s.email)
from public.club_staff s
join auth.users u on u.id = s.user_id
join public.organizations o on o.legacy_club
group by o.id, s.user_id
-- owner < organizer < coach: keep whichever role can do more.
on conflict (org_id, user_id) do update set role = least(org_members.role, excluded.role);

insert into public.invites (org_id, email, role)
select o.id, i.email, case when bool_or(i.role = 'board') then 'owner'::public.org_role else 'coach'::public.org_role end
from public.club_invites i join public.organizations o on o.legacy_club
where not exists (select 1 from public.org_members m left join auth.users u on u.id = m.user_id
                  where m.org_id = o.id and (lower(u.email) = i.email or lower(m.email) = i.email))
  and not exists (select 1 from public.invites x where x.org_id = o.id and x.email = i.email and x.accepted_at is null and x.revoked_at is null)
group by o.id, i.email;

-- ---------------------------------------------------------------------------
-- Who may do what, per club
-- ---------------------------------------------------------------------------

-- Runs this club's practices and roster: its owners, organizers and coaches.
create or replace function public.is_club_coach(p_org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_org_role(p_org, array['owner', 'organizer', 'coach']::public.org_role[]);
$$;

-- The clubs the signed-in person coaches (one lookup per query, for the row rules below).
create or replace function public.my_coach_orgs()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.org_id from public.org_members m
  where m.user_id = auth.uid() and public.is_club_coach(m.org_id);
$$;

-- How the signed-in person stands in a club: board (owner), coach, parent, or null.
create or replace function public.club_standing(p_org uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when p_org is null or auth.uid() is null or public.is_anonymous_user() or public.account_blocked() then null
    when public.has_org_role(p_org, array['owner']::public.org_role[]) then 'board'
    when public.is_club_coach(p_org) then 'coach'
    when exists (select 1 from public.guardians g
                 join public.club_members m on m.id = g.member_id
                 join public.organizations o on o.id = m.org_id
                 where g.user_id = auth.uid() and m.org_id = p_org and o.suspended_at is null) then 'parent'
  end;
$$;

-- Roster members of a club this person may see: everyone for coaches, their own shooters for parents.
create or replace function public.club_visible_members(p_org uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(case public.club_standing(p_org)
    when 'board' then (select array_agg(m.id) from public.club_members m where m.org_id = p_org)
    when 'coach' then (select array_agg(m.id) from public.club_members m where m.org_id = p_org)
    when 'parent' then (select array_agg(distinct m.id) from public.guardians g join public.club_members m on m.id = g.member_id
                        where g.user_id = auth.uid() and m.org_id = p_org)
  end, '{}'::uuid[]);
$$;

-- Which club a members page means: by its address name (organizations.slug), or, when none is
-- given, the only club this person belongs to.
create or replace function public.my_club(p_team text)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v_clubs uuid[];
begin
  if auth.uid() is null or public.is_anonymous_user() then
    return null;
  end if;
  if nullif(trim(coalesce(p_team, '')), '') is not null then
    return (select o.id from public.organizations o where o.slug = lower(trim(p_team)) and o.suspended_at is null);
  end if;
  select array_agg(distinct x.org_id) into v_clubs from (
    select m.org_id from public.org_members m where m.user_id = auth.uid()
    union
    select cm.org_id from public.guardians g join public.club_members cm on cm.id = g.member_id where g.user_id = auth.uid()
  ) x where public.club_standing(x.org_id) is not null;
  if cardinality(v_clubs) > 1 then
    raise exception 'You belong to more than one club. Choose which one to look at.' using errcode = '22023';
  end if;
  return v_clubs[1];
end;
$$;

-- Event roles. Running an event or practice comes only from today's role in its organization.
-- The staff rows written for whoever created an event, or for a coach the first time they score a
-- practice, only put a name on scores: they must not outlive that person's place in the club.
-- Staff rows still give volunteers (scorers and referees, by event code and PIN) their access, and
-- still count in full for an event with no organization.
create or replace function public.has_role(p_event uuid, p_roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select not public.account_blocked() and (exists (
    select 1 from public.staff s join public.events e on e.id = s.event_id
    where s.event_id = p_event and s.user_id = auth.uid() and s.role = any (p_roles)
      and e.kind <> 'practice' and (s.role <> 'admin' or e.org_id is null)
  ) or exists (
    select 1 from public.events e
    where e.id = p_event and e.org_id is not null
      and (public.has_org_role(e.org_id, array['owner', 'organizer']::public.org_role[])
           or (e.kind = 'practice' and public.is_club_coach(e.org_id)))
  ));
$$;

create or replace function public.my_staff_id(p_event uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select s.id into v_id from public.staff s
  where s.event_id = p_event and s.user_id = auth.uid()
  order by case s.role when 'admin' then 1 when 'referee' then 2 else 3 end
  limit 1;
  -- A coach scoring a practice gets a staff row the first time, so taps say who scored them.
  -- The row is only a name on the scores; access comes from the club (has_role).
  if v_id is null and exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice' and public.is_club_coach(e.org_id)) then
    insert into public.staff (event_id, user_id, role, display_name)
    values (p_event, auth.uid(), 'admin', coalesce(nullif(public.account_name(), ''), public.verified_email(), 'Coach'))
    on conflict on constraint staff_event_id_user_id_role_key do update set display_name = excluded.display_name
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Nothing crosses from one club to another
-- ---------------------------------------------------------------------------

-- A roster member or an event stays with its club, and an event stays an event, whoever edits it.
create or replace function public.stays_with_club()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if new.org_id is distinct from old.org_id then
      raise exception 'This can''t be moved to another organization.' using errcode = '42501';
    end if;
    if tg_table_name = 'events' and (to_jsonb(new) ->> 'kind') is distinct from (to_jsonb(old) ->> 'kind') then
      raise exception 'An event can''t become a practice, or a practice an event.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger events_stay_with_club before update on public.events for each row execute function public.stays_with_club();
create trigger club_members_stay_with_club before update on public.club_members for each row execute function public.stays_with_club();

-- A shooter or coach note may only point at a roster member of the same club.
create or replace function public.member_of_same_club()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.member_id is not null and not exists (
    select 1 from public.club_members m join public.events e on e.org_id = m.org_id
    where m.id = new.member_id and e.id = new.event_id) then
    raise exception 'That shooter isn''t on this club''s roster.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger shooters_member_same_club before insert or update of member_id, event_id on public.shooters
  for each row execute function public.member_of_same_club();
create trigger practice_notes_member_same_club before insert or update of member_id, event_id on public.practice_notes
  for each row execute function public.member_of_same_club();

drop policy club_members_coach on public.club_members;
create policy club_members_coach on public.club_members for all to authenticated
  using (org_id in (select public.my_coach_orgs())) with check (org_id in (select public.my_coach_orgs()));
drop policy guardians_coach on public.guardians;
create policy guardians_coach on public.guardians for all to authenticated
  using (exists (select 1 from public.club_members m where m.id = member_id and m.org_id in (select public.my_coach_orgs())))
  with check (user_id is null and exists (select 1 from public.club_members m where m.id = member_id and m.org_id in (select public.my_coach_orgs())));
drop policy practice_notes_coach on public.practice_notes;
create policy practice_notes_coach on public.practice_notes for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.kind = 'practice' and e.org_id in (select public.my_coach_orgs())))
  with check (exists (select 1 from public.events e where e.id = event_id and e.kind = 'practice' and e.org_id in (select public.my_coach_orgs())));

-- ---------------------------------------------------------------------------
-- Each club's own look and address
-- ---------------------------------------------------------------------------

-- What /t/<slug> shows before anyone signs in: the club's name and look, nothing else.
create or replace function public.team_look(p_team text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', o.name, 'slug', o.slug, 'branding', o.branding)
  from public.organizations o where o.slug = lower(trim(p_team)) and o.suspended_at is null;
$$;

create or replace function public.set_org_look(p_org uuid, p_branding jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_org_role(p_org, array['owner']::public.org_role[]) then
    raise exception 'Only owners can change the club''s look.' using errcode = '42501';
  end if;
  if p_branding is null or jsonb_typeof(p_branding) <> 'object' or pg_column_size(p_branding) > 8192 then
    raise exception 'That look couldn''t be saved.' using errcode = '22023';
  end if;
  update public.organizations set branding = p_branding where id = p_org;
end;
$$;

-- Logos live in the branding bucket under the event's id, or now the organization's (owners only).
create or replace function public.is_branding_folder_admin(p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  begin
    v_id := split_part(p_path, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.is_admin(v_id) or public.has_org_role(v_id, array['owner']::public.org_role[]);
end $$;

-- ---------------------------------------------------------------------------
-- Signing in
-- ---------------------------------------------------------------------------

-- Links a parent's verified email to their shooters (in every club), and says which clubs this
-- person coaches. Safe to call on every sign-in. "roles" is for pages from before clubs.
create or replace function public.claim_club_access()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := public.verified_email();
begin
  if public.adult_unconfirmed() then
    return jsonb_build_object('email', v_email, 'adult', false, 'roles', '[]'::jsonb, 'clubs', '[]'::jsonb, 'shooters', 0);
  end if;
  if v_email is not null then
    update public.guardians set user_id = auth.uid()
    where email = v_email and user_id is distinct from auth.uid();
  end if;

  return jsonb_build_object(
    'email', v_email,
    'adult', true,
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'role', m.role, 'branding', o.branding) order by lower(o.name))
      from public.org_members m join public.organizations o on o.id = m.org_id
      where m.user_id = auth.uid() and public.is_club_coach(o.id)), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(distinct public.club_standing(x)) from public.my_coach_orgs() x), '[]'::jsonb),
    'shooters', (select count(*) from public.guardians g where g.user_id = auth.uid() and auth.uid() is not null)
  );
end;
$$;

create or replace function public.my_account()
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
declare
  v_email text := public.verified_email();
begin
  if auth.uid() is null or public.is_anonymous_user() then
    return null;
  end if;
  return jsonb_build_object(
    'email', (select u.email from auth.users u where u.id = auth.uid()),
    'email_verified', v_email is not null,
    'name', public.account_name(),
    'adult', not public.adult_unconfirmed(),
    'platform_admin', public.is_platform_admin(),
    'orgs', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'role', m.role, 'suspended', o.suspended_at is not null) order by o.name)
      from public.org_members m join public.organizations o on o.id = m.org_id where m.user_id = auth.uid()), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'org_id', i.org_id, 'org_name', coalesce(o.name, i.org_name), 'role', i.role,
                                          'new_org', i.org_id is null, 'expires_at', i.expires_at) order by i.created_at)
      from public.invites i left join public.organizations o on o.id = i.org_id
      where v_email is not null and i.email = v_email and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
        and not exists (select 1 from public.org_members m where m.org_id = i.org_id and m.user_id = auth.uid())), '[]'::jsonb),
    -- Always empty now; phones still running the app from before clubs read it.
    'club_roles', '[]'::jsonb,
    'staff_events', (select count(*) from public.staff s join public.events e on e.id = s.event_id
                     where s.user_id = auth.uid() and e.kind = 'event' and (s.role <> 'admin' or e.org_id is null))
  );
end;
$$;

create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
declare
  v_me uuid := auth.uid();
  v_block jsonb;
begin
  if v_me is null or public.is_anonymous_user() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  v_block := public.account_delete_blockers();
  if jsonb_array_length(v_block) > 0 then
    raise exception 'You''re the only owner of %. Make someone else an owner first, or remove its people and events.',
      (select string_agg(x ->> 'org_name', ', ') from jsonb_array_elements(v_block) x) using errcode = '22023';
  end if;
  if exists (select 1 from public.platform_admins where user_id = v_me)
     and (select count(*) from public.platform_admins) = 1 then
    raise exception 'You''re the only Birdline admin, so this account can''t be deleted.' using errcode = '22023';
  end if;

  -- Organizations where I'm the only person and that have no events or practices go with the
  -- account, and so does their roster.
  delete from public.organizations o
  where exists (select 1 from public.org_members m where m.org_id = o.id and m.user_id = v_me and m.role = 'owner')
    and (select count(*) from public.org_members m where m.org_id = o.id) = 1
    and not exists (select 1 from public.events e where e.org_id = o.id);

  delete from public.staff where user_id = v_me;
  update public.guardians set user_id = null where user_id = v_me;
  delete from public.org_members where user_id = v_me;
  delete from public.platform_admins where user_id = v_me;
  delete from auth.users where id = v_me;
end;
$$;

-- ---------------------------------------------------------------------------
-- Practices, one club at a time
-- ---------------------------------------------------------------------------
drop function public.create_practice(date, text, text, uuid[], int);
create or replace function public.create_practice(p_date date, p_name text, p_venue text, p_member_ids uuid[], p_group_size int default 5, p_org uuid default null)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_event uuid;
  v_org uuid := p_org;
  v_clubs uuid[];
begin
  if v_org is null then
    select array_agg(x) into v_clubs from public.my_coach_orgs() x;
    if cardinality(v_clubs) > 1 then
      raise exception 'Choose which club the practice is for.' using errcode = '22023';
    end if;
    v_org := v_clubs[1];
  end if;
  if v_org is null or not public.is_club_coach(v_org) then
    raise exception 'Only the club''s coaches, organizers and owners can start a practice.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Pick the practice date.' using errcode = '22023';
  end if;

  insert into public.events (org_id, name, event_date, venue, kind, status, join_code, scorer_pin_hash, referee_pin_hash)
  values (
    v_org, coalesce(nullif(trim(p_name), ''), 'Practice'), p_date, nullif(trim(coalesce(p_venue, '')), ''), 'practice', 'live',
    -- Practices are scored by signed-in coaches; the code and PINs exist only because events require them.
    'P' || upper(substr(md5(gen_random_uuid()::text), 1, 9)),
    crypt(gen_random_uuid()::text, gen_salt('bf')), crypt(gen_random_uuid()::text, gen_salt('bf'))
  ) returning id into v_event;

  perform public.add_practice_shooters(v_event, coalesce(p_member_ids, '{}'), p_group_size);
  return v_event;
end;
$$;

create or replace function public.add_practice_shooters(p_event uuid, p_member_ids uuid[], p_group_size int default 5)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_member public.club_members;
  v_shooter uuid;
  v_squad uuid;
  v_order int;
  v_added int := 0;
  v_size int := greatest(1, least(coalesce(p_group_size, 5), 12));
begin
  if not public.is_admin(p_event) or not exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice') then
    raise exception 'Only coaches can change a practice.' using errcode = '42501';
  end if;

  for v_member in
    select m.* from public.club_members m
    join unnest(p_member_ids) with ordinality as x(id, ord) on x.id = m.id
    -- Only this club's own roster.
    where m.org_id = (select e.org_id from public.events e where e.id = p_event)
    order by x.ord
  loop
    continue when exists (select 1 from public.shooters s where s.event_id = p_event and s.member_id = v_member.id);

    insert into public.shooters (event_id, first_name, last_name, is_minor, member_id)
    values (p_event, v_member.first_name, v_member.last_name, v_member.is_minor, v_member.id)
    returning id into v_shooter;

    select q.id into v_squad from public.squads q
    where q.event_id = p_event and not q.is_practice
      and (select count(*) from public.squad_members m where m.squad_id = q.id) < v_size
    order by q.number desc limit 1;
    if v_squad is null then
      insert into public.squads (event_id, number)
      values (p_event, coalesce((select max(number) from public.squads where event_id = p_event), 0) + 1)
      returning id into v_squad;
    end if;
    select coalesce(max(shoot_order), 0) + 1 into v_order from public.squad_members where squad_id = v_squad;
    insert into public.squad_members (squad_id, shooter_id, shoot_order) values (v_squad, v_shooter, v_order);
    v_added := v_added + 1;
  end loop;
  return v_added;
end;
$$;

-- What a members page shows, filtered to the caller, for one club (p_team = organizations.slug).
drop function public.members_practice_data();
create or replace function public.members_practice_data(p_team text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_role text;
  v_ids uuid[];
  v_org uuid := public.my_club(p_team);
begin
  v_role := public.club_standing(v_org);
  if v_role is null then
    return jsonb_build_object('role', null, 'members', '[]'::jsonb, 'practices', '[]'::jsonb);
  end if;
  v_ids := public.club_visible_members(v_org);

  return jsonb_build_object(
    'role', v_role,
    'team', (select jsonb_build_object('name', o.name, 'slug', o.slug) from public.organizations o where o.id = v_org),
    'generated_at', now(),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', public.club_display_name(m.first_name, m.last_name),
        'division', m.division, 'active', m.active) order by m.first_name, m.last_name)
      from public.club_members m where m.id = any (v_ids)), '[]'::jsonb),
    'practices', coalesce((
      select jsonb_agg(p.j order by p.event_date, p.created_at)
      from (
        select e.event_date, e.created_at, jsonb_build_object(
          'id', e.id,
          'date', e.event_date,
          'name', e.name,
          'venue', e.venue,
          'attended', coalesce((select jsonb_agg(sh.member_id) from public.shooters sh
                                where sh.event_id = e.id and sh.member_id = any (v_ids)), '[]'::jsonb),
          'notes', coalesce((select jsonb_object_agg(n.member_id, n.note) from public.practice_notes n
                             where n.event_id = e.id and n.member_id = any (v_ids)), '{}'::jsonb),
          'rounds', coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', c.id,
              'no', c.round_no,
              'game_type', c.game_type,
              'turn_order', c.turn_order,
              'stations', (select jsonb_agg(jsonb_build_object('number', st.number, 'name', st.name, 'targets', st.target_meta) order by st.number)
                           from public.stations st where st.course_id = c.id),
              'scores', coalesce((
                select jsonb_agg(sc.j)
                from (
                  select jsonb_build_object(
                    'member', sh.member_id,
                    'start_post', re.start_post,
                    'yardage', re.yardage,
                    -- One character per target in station order: 1 hit, 0 miss, - not scored.
                    'results', string_agg(case es.result when 'hit' then '1' when 'miss' then '0' else '-' end, ''
                                          order by st.number, t.n),
                    -- Miss tags by target position (0-based).
                    'tags', coalesce(jsonb_object_agg((ord.pos - 1)::text, es.miss_tag) filter (where es.miss_tag is not null), '{}'::jsonb),
                    'malfunctions', (select count(*) from public.score_events x
                                     where x.shooter_id = sh.id and x.miss_tag = 'malfunction'
                                       and x.station_id in (select id from public.stations where course_id = c.id))
                  ) as j
                  from public.shooters sh
                  join public.stations st on st.course_id = c.id
                  cross join lateral generate_series(1, st.target_count) as t(n)
                  cross join lateral (select (select coalesce(sum(s2.target_count), 0) from public.stations s2
                                              where s2.course_id = c.id and s2.number < st.number) + t.n as pos) ord
                  left join public.effective_scores es on es.shooter_id = sh.id and es.station_id = st.id and es.target_no = t.n
                  left join public.round_entries re on re.course_id = c.id and re.shooter_id = sh.id
                  where sh.event_id = e.id and sh.member_id = any (v_ids)
                  group by sh.id, sh.member_id, re.start_post, re.yardage
                  having count(es.result) > 0
                ) sc), '[]'::jsonb)
            ) order by c.round_no)
            from public.courses c where c.event_id = e.id and c.round_no is not null), '[]'::jsonb)
        ) as j
        from public.events e
        where e.kind = 'practice' and e.org_id = v_org and e.deleted_at is null
          and exists (select 1 from public.shooters sh where sh.event_id = e.id and sh.member_id = any (v_ids))
      ) p), '[]'::jsonb)
  );
end;
$$;

drop function public.side_game_member_stats();
create or replace function public.side_game_member_stats(p_team text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_org uuid := public.my_club(p_team);
  v_ids uuid[] := public.club_visible_members(v_org);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'member', x.member_id, 'name', (select public.club_display_name(m.first_name, m.last_name) from public.club_members m where m.id = x.member_id),
      'practice', x.event_id, 'date', x.event_date, 'game', x.game_name,
      'played', x.played, 'won', x.won) order by x.event_date, x.game_name)
    from (
      select p.member_id, e.id as event_id, e.event_date, g.name as game_name,
             count(*) as played,
             count(*) filter (where rp.out_order is null and r.status = 'done') as won
      from public.side_game_round_players rp
      join public.side_game_rounds r on r.id = rp.round_id
      join public.side_game_players p on p.id = rp.player_id
      join public.side_games g on g.id = r.game_id
      join public.events e on e.id = r.event_id
      where e.kind = 'practice' and e.org_id = v_org and e.deleted_at is null and r.status = 'done'
        and p.member_id = any (v_ids)
      group by p.member_id, e.id, e.event_date, g.name
    ) x), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- The single-club pieces are no longer used
-- ---------------------------------------------------------------------------
drop function public.set_club_invite(text, public.club_role, boolean);
drop table public.club_settings, public.club_invites, public.club_staff;
drop function public.is_coach();
drop function public.is_board();
drop function public.has_club_role(public.club_role[]);
drop type public.club_role;
drop index public.organizations_one_legacy_club;
alter table public.organizations drop column legacy_club;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------
revoke all on function public.is_club_coach(uuid), public.club_standing(uuid), public.club_visible_members(uuid), public.my_club(text),
  public.stays_with_club(), public.member_of_same_club() from public, anon, authenticated;
revoke all on function public.my_coach_orgs(), public.set_org_look(uuid, jsonb), public.team_look(text),
  public.create_practice(date, text, text, uuid[], int, uuid), public.members_practice_data(text), public.side_game_member_stats(text)
  from public, anon;
grant execute on function public.my_coach_orgs(), public.set_org_look(uuid, jsonb), public.team_look(text),
  public.create_practice(date, text, text, uuid[], int, uuid), public.members_practice_data(text), public.side_game_member_stats(text)
  to authenticated;
-- A club's name and look are public, like its leaderboards.
grant execute on function public.team_look(text) to anon;
