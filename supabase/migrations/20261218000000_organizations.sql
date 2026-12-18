-- Organizations and invite-only access (decided by Brian, Dec 17, 2026).
--
-- Birdline is invite only. Every event and practice belongs to an organization (a club, team or
-- event host). Roles in an organization:
--   owner      runs the organization: members, invites, settings; everything an organizer can do
--   organizer  creates and manages all of the organization's events (and practices)
--   coach      runs the organization's practices
-- The Birdline admin (platform_admins) invites people to start new organizations; owners and
-- organizers invite people to theirs. An invite is accepted only by a signed-in account whose
-- verified email matches it. Volunteers still join events with the event code and PIN.
--
-- Poth Shooting Sports becomes the first organization; its events, practices, board members
-- (owners) and coaches move in. Practices, club members and guardians stay on the single-club
-- tables for now (phase 3 scopes them per organization).

create type public.org_role as enum ('owner', 'organizer', 'coach');

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 60),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$'),
  -- The organization the single-club tables (club_members, guardians, practices) belong to.
  legacy_club boolean not null default false,
  suspended_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index organizations_one_legacy_club on public.organizations (legacy_club) where legacy_club;

create table public.org_members (
  org_id uuid not null references public.organizations on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role public.org_role not null,
  email text not null default '',
  display_name text not null default '',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_members_user_idx on public.org_members (user_id);

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  -- Null = an invite to start a new organization (from the Birdline admin).
  org_id uuid references public.organizations on delete cascade,
  org_name text,
  email text not null check (email = lower(trim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role public.org_role not null,
  invited_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid,
  revoked_at timestamptz,
  check (org_id is not null or (org_name is not null and role = 'owner'))
);
create index invites_email_idx on public.invites (email);

create table public.platform_admins (
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.organizations enable row level security;
alter table public.org_members enable row level security;
alter table public.invites enable row level security;
alter table public.platform_admins enable row level security;

alter table public.events add column org_id uuid references public.organizations on delete restrict;
create index events_org_idx on public.events (org_id);
grant select (org_id) on public.events to authenticated;

-- ---------------------------------------------------------------------------
-- Who is who
-- ---------------------------------------------------------------------------

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user()
     and exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create or replace function public.has_org_role(p_org uuid, p_roles public.org_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user() and exists (
    select 1 from public.org_members m join public.organizations o on o.id = m.org_id
    where m.org_id = p_org and m.user_id = auth.uid() and m.role = any (p_roles) and o.suspended_at is null);
$$;

-- Owners and organizers manage every event and practice of their organization; coaches run its
-- practices. (Event staff rows and club coaches still work as before.)
create or replace function public.has_role(p_event uuid, p_roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff s
    where s.event_id = p_event and s.user_id = auth.uid() and s.role = any (p_roles)
  ) or (
    public.is_coach() and exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice')
  ) or exists (
    select 1 from public.events e
    where e.id = p_event and e.org_id is not null
      and (public.has_org_role(e.org_id, array['owner', 'organizer']::public.org_role[])
           or (e.kind = 'practice' and public.has_org_role(e.org_id, array['coach']::public.org_role[])))
  );
$$;

-- Club coach/board access now also comes from the club organization's members
-- (owner = board, organizer or coach = coach), alongside the older club invites.
create or replace function public.has_club_role(p_roles public.club_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select not public.is_anonymous_user() and (
    exists (select 1 from public.club_staff s where s.user_id = auth.uid() and s.role = any (p_roles))
    or exists (
      select 1 from public.org_members m join public.organizations o on o.id = m.org_id
      where o.legacy_club and o.suspended_at is null and m.user_id = auth.uid()
        and ((m.role = 'owner' and ('board' = any (p_roles) or 'coach' = any (p_roles)))
             or (m.role in ('organizer', 'coach') and 'coach' = any (p_roles)))));
$$;

-- Practices belong to the club organization.
create or replace function public.practice_org()
returns trigger language plpgsql as $$
begin
  if new.kind = 'practice' and new.org_id is null then
    new.org_id := (select id from public.organizations where legacy_club);
  end if;
  return new;
end;
$$;
drop trigger if exists events_practice_org on public.events;
create trigger events_practice_org before insert on public.events for each row execute function public.practice_org();

create or replace function public.org_slug(p_name text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_base text := trim(both '-' from left(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), 34));
  v_slug text;
  n int := 1;
begin
  if v_base = '' then v_base := 'club'; end if;
  v_slug := v_base;
  while exists (select 1 from public.organizations where slug = v_slug) loop
    n := n + 1;
    v_slug := v_base || '-' || n;
  end loop;
  return v_slug;
end;
$$;

create or replace function public.account_name()
returns text language sql stable security definer set search_path = public, auth as $$
  select coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'name'), ''), '')
  from auth.users u where u.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- The signed-in account
-- ---------------------------------------------------------------------------

-- Who am I: organizations, pending invites (for my verified email), Birdline admin.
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
    -- Older access paths still count (event staff, Poth club roles).
    'club_roles', coalesce((select jsonb_agg(distinct s.role) from public.club_staff s where s.user_id = auth.uid()), '[]'::jsonb),
    'staff_events', (select count(*) from public.staff s where s.user_id = auth.uid())
  );
end;
$$;

-- Events the signed-in person manages (their organizations' events, plus any they're admin staff on).
create or replace function public.my_events()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'name', e.name, 'event_date', e.event_date, 'join_code', e.join_code, 'status', e.status,
    'archived_at', e.archived_at, 'deleted_at', e.deleted_at, 'org_id', e.org_id, 'org_name', o.name) order by e.created_at desc), '[]'::jsonb)
  from public.events e left join public.organizations o on o.id = e.org_id
  where e.kind = 'event' and public.is_admin(e.id);
$$;

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------

-- p_org null: the Birdline admin invites someone to start a new organization called p_org_name.
-- Otherwise owners invite any role; organizers invite organizers and coaches.
create or replace function public.create_invite(p_org uuid, p_email text, p_role public.org_role, p_org_name text default null)
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_name text := nullif(trim(regexp_replace(coalesce(p_org_name, ''), '\s+', ' ', 'g')), '');
  v_id uuid;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if p_org is null then
    if not public.is_platform_admin() then
      raise exception 'Only the Birdline admin can invite new organizations.' using errcode = '42501';
    end if;
    if v_name is null or length(v_name) < 2 or length(v_name) > 60 then
      raise exception 'Give the organization a name (2 to 60 characters).' using errcode = '22023';
    end if;
    select id into v_id from public.invites
    where org_id is null and email = v_email and accepted_at is null and revoked_at is null and lower(org_name) = lower(v_name);
    if v_id is not null then
      update public.invites set expires_at = now() + interval '14 days', invited_by = auth.uid() where id = v_id;
      return v_id;
    end if;
    insert into public.invites (org_id, org_name, email, role, invited_by) values (null, v_name, v_email, 'owner', auth.uid())
    returning id into v_id;
    return v_id;
  end if;

  if not (public.has_org_role(p_org, array['owner']::public.org_role[])
          or (p_role <> 'owner' and public.has_org_role(p_org, array['organizer']::public.org_role[]))) then
    raise exception 'Only owners can invite owners, and only owners and organizers can invite people.' using errcode = '42501';
  end if;
  if exists (select 1 from public.org_members m join auth.users u on u.id = m.user_id
             where m.org_id = p_org and lower(u.email) = v_email) then
    raise exception '% is already a member. Change their role instead.', v_email using errcode = '22023';
  end if;
  select id into v_id from public.invites
  where org_id = p_org and email = v_email and accepted_at is null and revoked_at is null;
  if v_id is not null then
    update public.invites set role = p_role, expires_at = now() + interval '14 days', invited_by = auth.uid() where id = v_id;
    return v_id;
  end if;
  insert into public.invites (org_id, email, role, invited_by) values (p_org, v_email, p_role, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

-- What an invite link shows before accepting (no email address in it).
create or replace function public.invite_info(p_invite uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'org_name', coalesce(o.name, i.org_name), 'role', i.role, 'new_org', i.org_id is null,
    'status', case when i.revoked_at is not null then 'revoked' when i.accepted_at is not null then 'accepted'
                   when i.expires_at <= now() then 'expired' else 'open' end,
    'for_me', i.email = public.verified_email())
  from public.invites i left join public.organizations o on o.id = i.org_id where i.id = p_invite;
$$;

create or replace function public.accept_invite(p_invite uuid)
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare
  i public.invites;
  v_email text := public.verified_email();
  v_org uuid;
begin
  select * into i from public.invites where id = p_invite for update;
  if i.id is null or i.revoked_at is not null then
    raise exception 'This invite was withdrawn. Ask for a new one.' using errcode = '22023';
  end if;
  if i.accepted_at is not null then
    raise exception 'This invite was already used.' using errcode = '22023';
  end if;
  if i.expires_at <= now() then
    raise exception 'This invite has expired. Ask for a new one.' using errcode = '22023';
  end if;
  if v_email is null or v_email <> i.email then
    raise exception 'This invite is for a different email address. Sign in with the address it was sent to.' using errcode = '42501';
  end if;

  if i.org_id is null then
    insert into public.organizations (name, slug, created_by) values (i.org_name, public.org_slug(i.org_name), auth.uid())
    returning id into v_org;
  else
    v_org := i.org_id;
  end if;
  insert into public.org_members (org_id, user_id, role, email, display_name)
  values (v_org, auth.uid(), i.role, v_email, public.account_name())
  on conflict (org_id, user_id) do update set role = excluded.role, email = excluded.email;
  update public.invites set accepted_at = now(), accepted_by = auth.uid() where id = p_invite;
  return v_org;
end;
$$;

-- The invitee turns it down, or an owner/organizer (or the Birdline admin) withdraws it.
create or replace function public.revoke_invite(p_invite uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  i public.invites;
begin
  select * into i from public.invites where id = p_invite;
  if i.id is null then
    raise exception 'That invite no longer exists.' using errcode = '22023';
  end if;
  if not (i.email = public.verified_email() or public.is_platform_admin()
          or (i.org_id is not null and public.has_org_role(i.org_id, array['owner', 'organizer']::public.org_role[]))) then
    raise exception 'You can''t change that invite.' using errcode = '42501';
  end if;
  update public.invites set revoked_at = now() where id = p_invite and accepted_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Managing an organization
-- ---------------------------------------------------------------------------

create or replace function public.org_details(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
declare
  o public.organizations;
  v_manage boolean := public.has_org_role(p_org, array['owner', 'organizer']::public.org_role[]);
begin
  select * into o from public.organizations where id = p_org;
  if o.id is null or not (public.has_org_role(p_org, array['owner', 'organizer', 'coach']::public.org_role[]) or public.is_platform_admin()) then
    raise exception 'You''re not a member of that organization.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'id', o.id, 'name', o.name, 'slug', o.slug, 'suspended', o.suspended_at is not null,
    'my_role', (select role from public.org_members where org_id = p_org and user_id = auth.uid()),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', coalesce(u.email, m.email),
             'name', coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'name'), ''), m.display_name),
             'role', m.role, 'me', m.user_id = auth.uid(), 'since', m.created_at) order by m.role, lower(coalesce(u.email, m.email)))
      from public.org_members m left join auth.users u on u.id = m.user_id where m.org_id = p_org), '[]'::jsonb),
    'invites', case when v_manage or public.is_platform_admin() then coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role, 'expires_at', i.expires_at,
                                          'expired', i.expires_at <= now()) order by i.created_at desc)
      from public.invites i where i.org_id = p_org and i.accepted_at is null and i.revoked_at is null), '[]'::jsonb) else '[]'::jsonb end,
    'events', (select count(*) from public.events e where e.org_id = p_org and e.kind = 'event' and e.deleted_at is null)
  );
end;
$$;

create or replace function public.rename_organization(p_org uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text := trim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if not public.has_org_role(p_org, array['owner']::public.org_role[]) then
    raise exception 'Only owners can rename the organization.' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 60 then
    raise exception 'Organization names are 2 to 60 characters.' using errcode = '22023';
  end if;
  update public.organizations set name = v_name where id = p_org;
end;
$$;

create or replace function public.set_org_member_role(p_org uuid, p_user uuid, p_role public.org_role)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_org_role(p_org, array['owner']::public.org_role[]) then
    raise exception 'Only owners can change roles.' using errcode = '42501';
  end if;
  if p_role <> 'owner' and (select role from public.org_members where org_id = p_org and user_id = p_user) = 'owner'
     and (select count(*) from public.org_members where org_id = p_org and role = 'owner') <= 1 then
    raise exception 'Every organization needs an owner. Make someone else an owner first.' using errcode = '22023';
  end if;
  update public.org_members set role = p_role where org_id = p_org and user_id = p_user;
  if not found then
    raise exception 'That person isn''t a member.' using errcode = '22023';
  end if;
end;
$$;

-- An owner removes someone, or a member leaves.
create or replace function public.remove_org_member(p_org uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (p_user = auth.uid() or public.has_org_role(p_org, array['owner']::public.org_role[])) then
    raise exception 'Only owners can remove people.' using errcode = '42501';
  end if;
  if (select role from public.org_members where org_id = p_org and user_id = p_user) = 'owner'
     and (select count(*) from public.org_members where org_id = p_org and role = 'owner') <= 1 then
    raise exception 'Every organization needs an owner. Make someone else an owner first.' using errcode = '22023';
  end if;
  delete from public.org_members where org_id = p_org and user_id = p_user;
end;
$$;

-- The Birdline admin's overview: organizations and pending new-organization invites.
create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Birdline admin can see that.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'orgs', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug, 'suspended', o.suspended_at is not null, 'created_at', o.created_at,
        'members', (select count(*) from public.org_members m where m.org_id = o.id),
        'owners', (select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) from public.org_members m join auth.users u on u.id = m.user_id where m.org_id = o.id and m.role = 'owner'),
        'events', (select count(*) from public.events e where e.org_id = o.id and e.kind = 'event' and e.deleted_at is null)) order by o.name)
      from public.organizations o), '[]'::jsonb),
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'org_name', i.org_name, 'expires_at', i.expires_at, 'expired', i.expires_at <= now()) order by i.created_at desc)
      from public.invites i where i.org_id is null and i.accepted_at is null and i.revoked_at is null), '[]'::jsonb)
  );
end;
$$;

-- Coach-app access: club roles from older club invites or from the club organization.
create or replace function public.claim_club_access()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := public.verified_email();
begin
  if v_email is not null then
    insert into public.club_staff (user_id, role, email)
    select auth.uid(), i.role, v_email from public.club_invites i where i.email = v_email
    on conflict (user_id, role) do update set email = excluded.email;

    update public.guardians set user_id = auth.uid()
    where email = v_email and user_id is distinct from auth.uid();
  end if;

  return jsonb_build_object(
    'email', v_email,
    'roles', (select coalesce(jsonb_agg(r order by r), '[]'::jsonb) from (
      select s.role::text as r from public.club_staff s where s.user_id = auth.uid()
      union select 'board' where public.has_club_role(array['board']::public.club_role[])
      union select 'coach' where public.has_club_role(array['coach']::public.club_role[])) x),
    'shooters', (select count(*) from public.guardians g
                 join public.club_members m on m.id = g.member_id
                 where g.user_id = auth.uid() and auth.uid() is not null)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Creating events: owners and organizers only, inside an organization
-- ---------------------------------------------------------------------------
drop function if exists public.create_event(text, text, text, text, text);
create or replace function public.create_event(
  p_name text,
  p_join_code text,
  p_scorer_pin text,
  p_referee_pin text,
  p_display_name text default '',
  p_org uuid default null
) returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  v_event uuid;
  v_org uuid := p_org;
begin
  if auth.uid() is null or public.is_anonymous_user() then
    raise exception 'Sign in with an organizer account to create an event.' using errcode = '42501';
  end if;
  if v_org is null then
    select m.org_id into v_org from public.org_members m join public.organizations o on o.id = m.org_id
    where m.user_id = auth.uid() and m.role in ('owner', 'organizer') and o.suspended_at is null;
    if (select count(*) from public.org_members m join public.organizations o on o.id = m.org_id
        where m.user_id = auth.uid() and m.role in ('owner', 'organizer') and o.suspended_at is null) > 1 then
      raise exception 'Choose which organization the event is for.' using errcode = '22023';
    end if;
  end if;
  if v_org is null or not public.has_org_role(v_org, array['owner', 'organizer']::public.org_role[]) then
    raise exception 'Birdline is invite only. You need to be an owner or organizer of an organization to create events.' using errcode = '42501';
  end if;
  if p_scorer_pin !~ '^[0-9]{4,8}$' or p_referee_pin !~ '^[0-9]{4,8}$' then
    raise exception 'PINs must be 4 to 8 digits.' using errcode = '22023';
  end if;
  if p_scorer_pin = p_referee_pin then
    raise exception 'The scorer and referee PINs must differ.' using errcode = '22023';
  end if;

  insert into public.events (name, join_code, scorer_pin_hash, referee_pin_hash, org_id)
  values (p_name, upper(p_join_code), crypt(p_scorer_pin, gen_salt('bf')), crypt(p_referee_pin, gen_salt('bf')), v_org)
  returning id into v_event;

  insert into public.courses (event_id) values (v_event);
  insert into public.staff (event_id, user_id, role, display_name) values (v_event, auth.uid(), 'admin', coalesce(p_display_name, ''));
  return v_event;
end;
$$;

-- ---------------------------------------------------------------------------
-- Poth Shooting Sports: the first organization
-- ---------------------------------------------------------------------------
do $$
declare
  v_org uuid;
begin
  insert into public.organizations (name, slug, legacy_club) values ('Poth Shooting Sports', 'poth', true)
  on conflict (slug) do update set legacy_club = true
  returning id into v_org;
  update public.events set org_id = v_org where org_id is null;
  -- Board members become owners; coaches stay coaches. Event admins become organizers.
  insert into public.org_members (org_id, user_id, role, email)
  select v_org, s.user_id, case when bool_or(s.role = 'board') then 'owner'::public.org_role else 'coach'::public.org_role end, max(s.email)
  from public.club_staff s join auth.users u on u.id = s.user_id group by s.user_id
  on conflict do nothing;
  insert into public.org_members (org_id, user_id, role, email)
  select distinct v_org, s.user_id, 'organizer'::public.org_role, coalesce(u.email, '')
  from public.staff s join auth.users u on u.id = s.user_id
  where s.role = 'admin' and not coalesce(u.is_anonymous, false)
  on conflict do nothing;
  -- Brian is the Birdline admin.
  insert into public.platform_admins (user_id)
  select id from auth.users where lower(email) in ('brian@brianjrichardson.com', 'brian@pothshootingsports.org')
  on conflict do nothing;
end $$;

revoke all on function public.is_platform_admin(), public.has_org_role(uuid, public.org_role[]), public.org_slug(text),
  public.account_name(), public.practice_org() from public, anon, authenticated;
grant execute on function public.is_platform_admin(), public.has_org_role(uuid, public.org_role[]) to authenticated;
revoke all on function public.my_account(), public.my_events(), public.create_invite(uuid, text, public.org_role, text),
  public.invite_info(uuid), public.accept_invite(uuid), public.revoke_invite(uuid), public.org_details(uuid),
  public.rename_organization(uuid, text), public.set_org_member_role(uuid, uuid, public.org_role),
  public.remove_org_member(uuid, uuid), public.create_event(text, text, text, text, text, uuid), public.admin_overview()
  from public, anon;
grant execute on function public.my_account(), public.my_events(), public.create_invite(uuid, text, public.org_role, text),
  public.invite_info(uuid), public.accept_invite(uuid), public.revoke_invite(uuid), public.org_details(uuid),
  public.rename_organization(uuid, text), public.set_org_member_role(uuid, uuid, public.org_role),
  public.remove_org_member(uuid, uuid), public.create_event(text, text, text, text, text, uuid), public.admin_overview()
  to authenticated;
-- Anyone (signed in or not) can see what an invite link is for.
grant execute on function public.invite_info(uuid) to anon;
