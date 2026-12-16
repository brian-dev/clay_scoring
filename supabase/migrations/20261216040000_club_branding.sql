-- The club's own look for the coaches' practice tracker (same shape as events.branding,
-- validated by the app in packages/core/src/branding.ts). One row per database for now;
-- it moves onto the teams table when Birdline becomes multi-team.

create table if not exists public.club_settings (
  id boolean primary key default true check (id),
  branding jsonb not null default '{}'::jsonb
    check (jsonb_typeof(branding) = 'object' and pg_column_size(branding) <= 8192),
  updated_at timestamptz not null default now()
);
insert into public.club_settings (id) values (true) on conflict do nothing;

alter table public.club_settings enable row level security;

-- The look is public (it is what the sign-in page shows); only the board changes it.
revoke all on public.club_settings from anon, authenticated;
grant select on public.club_settings to anon, authenticated;
grant update (branding) on public.club_settings to authenticated;

drop policy if exists club_settings_read on public.club_settings;
create policy club_settings_read on public.club_settings for select to anon, authenticated using (true);
drop policy if exists club_settings_board_update on public.club_settings;
create policy club_settings_board_update on public.club_settings for update to authenticated
  using (public.is_board()) with check (public.is_board());
