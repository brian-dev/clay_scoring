-- Names: every shooter, minors included, appears by first and last name (club decision,
-- December 2026). The members area on the team site gets full names from here.
create or replace function public.club_display_name(p_first text, p_last text)
returns text language sql immutable set search_path = '' as $$
  select trim(regexp_replace(trim(coalesce(p_first, '')) || ' ' || trim(coalesce(p_last, '')), '\s+', ' ', 'g'));
$$;
