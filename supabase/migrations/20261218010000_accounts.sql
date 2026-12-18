-- Accounts, phase 2 (Brian, Dec 17, 2026): suspend accounts and organizations (Birdline admin),
-- delete your own account, and the admin's list of accounts.
--
-- Suspending an account bans it in Supabase Auth (no new sign-ins or token refreshes), signs it
-- out everywhere, and makes every access check refuse it right away.
-- Deleting an account removes the sign-in and every membership and role. Scores, events and
-- organizations stay. Someone who is the only owner of an organization that has other people or
-- events must hand it over first.

create or replace function public.account_suspended()
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists (select 1 from auth.users u where u.id = auth.uid() and u.banned_until > now());
$$;

create or replace function public.has_org_role(p_org uuid, p_roles public.org_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user() and not public.account_suspended() and exists (
    select 1 from public.org_members m join public.organizations o on o.id = m.org_id
    where m.org_id = p_org and m.user_id = auth.uid() and m.role = any (p_roles) and o.suspended_at is null);
$$;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_anonymous_user() and not public.account_suspended()
     and exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

-- Same as before, but a suspended account has no roles.
create or replace function public.has_role(p_event uuid, p_roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select not public.account_suspended() and (exists (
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
  select not public.is_anonymous_user() and not public.account_suspended() and (
    exists (select 1 from public.club_staff s where s.user_id = auth.uid() and s.role = any (p_roles))
    or exists (
      select 1 from public.org_members m join public.organizations o on o.id = m.org_id
      where o.legacy_club and o.suspended_at is null and m.user_id = auth.uid()
        and ((m.role = 'owner' and ('board' = any (p_roles) or 'coach' = any (p_roles)))
             or (m.role in ('organizer', 'coach') and 'coach' = any (p_roles)))));
$$;

-- ---------------------------------------------------------------------------
-- Deleting your own account
-- ---------------------------------------------------------------------------

-- What would stop a delete (shown on the account page before you try).
create or replace function public.account_delete_blockers()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('org_id', o.id, 'org_name', o.name,
           'people', (select count(*) from public.org_members x where x.org_id = o.id) - 1,
           'events', (select count(*) from public.events e where e.org_id = o.id)) order by o.name), '[]'::jsonb)
  from public.org_members m join public.organizations o on o.id = m.org_id
  where m.user_id = auth.uid() and m.role = 'owner'
    and (select count(*) from public.org_members x where x.org_id = o.id and x.role = 'owner') = 1
    and ((select count(*) from public.org_members x where x.org_id = o.id) > 1
         or exists (select 1 from public.events e where e.org_id = o.id));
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

  -- Organizations where I'm the only person and that have no events go with the account.
  delete from public.organizations o
  where exists (select 1 from public.org_members m where m.org_id = o.id and m.user_id = v_me and m.role = 'owner')
    and (select count(*) from public.org_members m where m.org_id = o.id) = 1
    and not exists (select 1 from public.events e where e.org_id = o.id);

  delete from public.staff where user_id = v_me;
  delete from public.club_staff where user_id = v_me;
  update public.guardians set user_id = null where user_id = v_me;
  delete from public.org_members where user_id = v_me;
  delete from public.platform_admins where user_id = v_me;
  delete from auth.users where id = v_me;
end;
$$;

-- ---------------------------------------------------------------------------
-- The Birdline admin: accounts, suspending
-- ---------------------------------------------------------------------------

create or replace function public.admin_accounts()
returns jsonb language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Birdline admin can see that.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', u.id, 'email', u.email,
      'name', coalesce(nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(trim(u.raw_user_meta_data ->> 'name'), ''), ''),
      'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at, 'verified', u.email_confirmed_at is not null,
      'suspended', coalesce(u.banned_until > now(), false), 'me', u.id = auth.uid(),
      'platform_admin', exists (select 1 from public.platform_admins p where p.user_id = u.id),
      'orgs', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'role', m.role) order by o.name)
                        from public.org_members m join public.organizations o on o.id = m.org_id where m.user_id = u.id), '[]'::jsonb))
      order by u.created_at desc)
    from auth.users u where not coalesce(u.is_anonymous, false)), '[]'::jsonb);
end;
$$;

create or replace function public.admin_set_account_suspended(p_user uuid, p_suspended boolean)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Birdline admin can do that.' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'You can''t suspend your own account.' using errcode = '22023';
  end if;
  update auth.users set banned_until = case when p_suspended then 'infinity'::timestamptz end where id = p_user;
  if not found then
    raise exception 'That account no longer exists.' using errcode = '22023';
  end if;
  -- Sign them out everywhere now (their next request needs a fresh sign-in, which is refused).
  if p_suspended and to_regclass('auth.sessions') is not null then
    execute 'delete from auth.sessions where user_id = $1' using p_user;
  end if;
end;
$$;

create or replace function public.admin_set_org_suspended(p_org uuid, p_suspended boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Only the Birdline admin can do that.' using errcode = '42501';
  end if;
  update public.organizations set suspended_at = case when p_suspended then now() end where id = p_org;
  if not found then
    raise exception 'That organization no longer exists.' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.account_suspended() from public, anon, authenticated;
revoke all on function public.account_delete_blockers(), public.delete_my_account(), public.admin_accounts(),
  public.admin_set_account_suspended(uuid, boolean), public.admin_set_org_suspended(uuid, boolean) from public, anon;
grant execute on function public.account_delete_blockers(), public.delete_my_account(), public.admin_accounts(),
  public.admin_set_account_suspended(uuid, boolean), public.admin_set_org_suspended(uuid, boolean) to authenticated;
