-- Tidy-ups from Supabase's database checks (security and performance advisors).

-- Fixed search paths for the two helpers that didn't set one.
alter function public.is_anonymous_user() set search_path = '';
alter function public.club_display_name(text, text) set search_path = '';

-- Internal helpers: only the app's own functions call these, so signed-in users don't need them.
revoke execute on function public.verified_email(), public.has_club_role(public.club_role[]),
  public.club_display_name(text, text) from authenticated;

-- Look up the caller once per query instead of once per row.
alter policy staff_self_read on public.staff
  using (user_id = (select auth.uid()) or public.is_admin(event_id));
alter policy club_staff_read on public.club_staff
  using (user_id = (select auth.uid()) or public.is_board());
