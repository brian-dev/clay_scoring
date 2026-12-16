-- Event branding: theme, title, tagline, accent colour, mark or logo, sponsor names.
-- The app validates and clamps every field (packages/core/src/branding.ts) before showing it;
-- the database only keeps it a small JSON object.

alter table public.events
  add column if not exists branding jsonb not null default '{}'::jsonb;

alter table public.events drop constraint if exists events_branding_shape;
alter table public.events add constraint events_branding_shape
  check (jsonb_typeof(branding) = 'object' and pg_column_size(branding) <= 8192);

grant select (branding) on public.events to authenticated;
grant update (branding) on public.events to authenticated;

-- True when the caller is an admin of the event whose id is the first folder of a storage path.
create or replace function public.is_branding_folder_admin(p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_event uuid;
begin
  begin
    v_event := split_part(p_path, '/', 1)::uuid;
  exception when others then
    return false;
  end;
  return public.is_admin(v_event);
end $$;
revoke all on function public.is_branding_folder_admin(text) from public, anon;
grant execute on function public.is_branding_folder_admin(text) to authenticated;

-- Public bucket for event logos (Supabase only): <event_id>/<file>. Admins of that event upload and remove.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('branding', 'branding', true, 524288, array['image/png', 'image/jpeg', 'image/webp'])
    on conflict (id) do update
      set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

    execute 'drop policy if exists branding_admin_insert on storage.objects';
    execute 'drop policy if exists branding_admin_delete on storage.objects';
    execute $p$create policy branding_admin_insert on storage.objects for insert to authenticated
      with check (bucket_id = 'branding' and public.is_branding_folder_admin(name))$p$;
    execute $p$create policy branding_admin_delete on storage.objects for delete to authenticated
      using (bucket_id = 'branding' and public.is_branding_folder_admin(name))$p$;
  end if;
end $$;

-- A new look (or a renamed event) shows on the public boards without waiting for the next score:
-- rebuild the standings files when either changes.
create or replace function public.events_branding_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.request_standings_build(new.id);
  return new;
end $$;
revoke all on function public.events_branding_changed() from public, anon, authenticated;

drop trigger if exists events_branding_rebuild on public.events;
create trigger events_branding_rebuild
  after update of branding, name on public.events
  for each row
  when (old.branding is distinct from new.branding or old.name is distinct from new.name)
  execute function public.events_branding_changed();
