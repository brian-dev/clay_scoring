-- Accounts are for adults (decided by Brian, Dec 17, 2026): no one under 18 may open an account.
--
-- Every named account (organizer, coach, parent, Birdline admin) must confirm "I'm 18 or older"
-- once before it can do anything. Until then every role check refuses it, invites can't be
-- accepted, and club roles and shooters aren't linked. Someone who says they're under 18 deletes
-- the account on the spot. Birdline never asks for or stores a birth date.
-- Volunteer scorers don't open accounts: they score with the event code and PIN on a temporary,
-- anonymous sign-in, so this doesn't apply to them.

create table public.adult_confirmations (
  user_id uuid primary key references auth.users on delete cascade,
  confirmed_at timestamptz not null default now()
);
alter table public.adult_confirmations enable row level security;

-- Signed-in, named, and hasn't confirmed they're 18 or older.
create or replace function public.adult_unconfirmed()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user()
     and not exists (select 1 from public.adult_confirmations a where a.user_id = auth.uid());
$$;

-- Anything that stops a named account from using its roles.
create or replace function public.account_blocked()
returns boolean language sql stable security definer set search_path = public as $$
  select public.account_suspended() or public.adult_unconfirmed();
$$;

create or replace function public.confirm_adult()
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_anonymous_user() then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  insert into public.adult_confirmations (user_id) values (auth.uid()) on conflict do nothing;
end;
$$;

-- Role checks: same as before, but an unconfirmed account has no roles.
create or replace function public.has_org_role(p_org uuid, p_roles public.org_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user() and not public.account_blocked() and exists (
    select 1 from public.org_members m join public.organizations o on o.id = m.org_id
    where m.org_id = p_org and m.user_id = auth.uid() and m.role = any (p_roles) and o.suspended_at is null);
$$;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user() and not public.account_blocked()
     and exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create or replace function public.has_role(p_event uuid, p_roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select not public.account_blocked() and (exists (
    select 1 from public.staff s
    where s.event_id = p_event and s.user_id = auth.uid() and s.role = any (p_roles)
  ) or (
    public.is_coach() and exists (select 1 from public.events e where e.id = p_event and e.kind = 'practice')
  ) or exists (
    select 1 from public.events e
    where e.id = p_event and e.org_id is not null
      and (public.has_org_role(e.org_id, array['owner', 'organizer']::public.org_role[])
           or (e.kind = 'practice' and public.has_org_role(e.org_id, array['coach']::public.org_role[])))
  ));
$$;

create or replace function public.has_club_role(p_roles public.club_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select not public.is_anonymous_user() and not public.account_blocked() and (
    exists (select 1 from public.club_staff s where s.user_id = auth.uid() and s.role = any (p_roles))
    or exists (
      select 1 from public.org_members m join public.organizations o on o.id = m.org_id
      where o.legacy_club and o.suspended_at is null and m.user_id = auth.uid()
        and ((m.role = 'owner' and ('board' = any (p_roles) or 'coach' = any (p_roles)))
             or (m.role in ('organizer', 'coach') and 'coach' = any (p_roles)))));
$$;

-- My account now says whether I've confirmed I'm an adult.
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
    'club_roles', coalesce((select jsonb_agg(distinct s.role) from public.club_staff s where s.user_id = auth.uid()), '[]'::jsonb),
    'staff_events', (select count(*) from public.staff s where s.user_id = auth.uid())
  );
end;
$$;

-- Accepting an invite needs the adult confirmation first.
create or replace function public.accept_invite(p_invite uuid)
returns uuid language plpgsql security definer set search_path = public, auth as $$
declare
  i public.invites;
  v_email text := public.verified_email();
  v_org uuid;
begin
  if public.adult_unconfirmed() then
    raise exception 'Birdline accounts are for adults. Confirm you''re 18 or older first.' using errcode = '42501';
  end if;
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

-- Coach app and team-site members page: nothing is linked until the adult confirmation.
create or replace function public.claim_club_access()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := public.verified_email();
begin
  if public.adult_unconfirmed() then
    return jsonb_build_object('email', v_email, 'adult', false, 'roles', '[]'::jsonb, 'shooters', 0);
  end if;
  if v_email is not null then
    insert into public.club_staff (user_id, role, email)
    select auth.uid(), i.role, v_email from public.club_invites i where i.email = v_email
    on conflict (user_id, role) do update set email = excluded.email;

    update public.guardians set user_id = auth.uid()
    where email = v_email and user_id is distinct from auth.uid();
  end if;

  return jsonb_build_object(
    'email', v_email,
    'adult', true,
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

revoke all on function public.adult_unconfirmed(), public.account_blocked() from public, anon, authenticated;
revoke all on function public.confirm_adult() from public, anon;
grant execute on function public.confirm_adult() to authenticated;
