-- Generated squad team names are picked at random from the unused ones (Brian, Dec 17, 2026),
-- instead of in list order. "Squad N" once every name is taken.
create or replace function public.next_squad_team_name(p_event uuid, p_number int)
returns text language sql volatile security definer set search_path = public as $$
  select coalesce(
    (select n from unnest(public.squad_team_names()) as x(n)
     where not exists (select 1 from public.teams t where t.event_id = p_event and lower(t.name) = lower(x.n))
     order by random() limit 1),
    'Squad ' || p_number);
$$;
revoke all on function public.next_squad_team_name(uuid, int) from public, anon, authenticated;
