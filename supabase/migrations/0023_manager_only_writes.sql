-- Mitron Thane — 0023_manager_only_writes.sql
--
-- Until now any staff login (captain or kitchen) could change the menu,
-- prices, add-ons, tables and app settings by calling the database
-- directly with their own login, even though the app only offers those
-- screens to managers. This makes the database enforce the same rule:
-- only managers change them. Everyone can still read them as before.
--
-- Run this whole file once in Supabase -> SQL Editor. Safe to run on the
-- current app (the app already only does these writes as a manager), and
-- safe to re-run.

create or replace function public.is_manager()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.admin_users where id = auth.uid() and role = 'manager');
$$;

grant execute on function public.is_manager() to authenticated;

drop policy if exists "admins manage categories" on public.categories;
drop policy if exists "managers manage categories" on public.categories;
create policy "managers manage categories"
  on public.categories for all
  to authenticated
  using (public.is_manager())
  with check (public.is_manager());

drop policy if exists "admins manage menu items" on public.menu_items;
drop policy if exists "managers manage menu items" on public.menu_items;
create policy "managers manage menu items"
  on public.menu_items for all
  to authenticated
  using (public.is_manager())
  with check (public.is_manager());

drop policy if exists "admins manage menu item variants" on public.menu_item_variants;
drop policy if exists "managers manage menu item variants" on public.menu_item_variants;
create policy "managers manage menu item variants"
  on public.menu_item_variants for all
  to authenticated
  using (public.is_manager())
  with check (public.is_manager());

drop policy if exists "admins manage menu addons" on public.menu_addons;
drop policy if exists "managers manage menu addons" on public.menu_addons;
create policy "managers manage menu addons"
  on public.menu_addons for all
  to authenticated
  using (public.is_manager())
  with check (public.is_manager());

-- (Everyone keeps reading tables through "public can read tables".)
drop policy if exists "admins manage tables" on public.tables;
drop policy if exists "managers manage tables" on public.tables;
create policy "managers manage tables"
  on public.tables for all
  to authenticated
  using (public.is_manager())
  with check (public.is_manager());

drop policy if exists "admins update app settings" on public.app_settings;
drop policy if exists "managers update app settings" on public.app_settings;
create policy "managers update app settings"
  on public.app_settings for update
  to authenticated
  using (public.is_manager())
  with check (public.is_manager());
