-- Mitron Thane — QR table ordering
-- 0019_captains.sql: captains and their tables for the day.
--
-- * New staff role 'captain' and a display name for every staff login.
-- * captain_tables: which captain is looking after which table today. One
--   captain per table. Picks belong to a "shift day" that starts at 6 AM
--   India time, so every morning all tables start unpicked again.
-- * A captain sees, and gets alerts for, only the tables they picked
--   today. Managers and kitchen see every table, including unpicked ones.
--
-- Run this whole file once in Supabase -> SQL Editor, BEFORE deploying the
-- app update that uses it. Safe to run on the current app: it only adds.

alter type public.admin_role add value if not exists 'captain';

alter table public.admin_users add column if not exists name text;

-- The signed-in staff member's role as text (text, not the enum, so this
-- file can compare against the 'captain' value it adds above).
create or replace function public.current_admin_role()
returns text
language sql
security definer
set search_path = public
stable
as $$
  select role::text from public.admin_users where id = auth.uid();
$$;

-- Today's shift day: the date in India, rolling over at 6 AM (so a table
-- picked at 11 PM is still "today" at 1 AM).
create or replace function public.current_shift_date()
returns date
language sql
stable
as $$
  select ((now() at time zone 'Asia/Kolkata') - interval '6 hours')::date;
$$;

create table if not exists public.captain_tables (
  table_id uuid primary key references public.tables(id) on delete cascade,
  captain_id uuid not null references public.admin_users(id) on delete cascade,
  shift_date date not null default public.current_shift_date(),
  assigned_at timestamptz not null default now()
);

create index if not exists captain_tables_captain_id_idx on public.captain_tables(captain_id);

-- Any pick (new, or taking over yesterday's row for the same table) counts
-- for today.
create or replace function public.captain_tables_stamp()
returns trigger
language plpgsql
as $$
begin
  new.shift_date := public.current_shift_date();
  new.assigned_at := now();
  return new;
end;
$$;

drop trigger if exists captain_tables_stamp on public.captain_tables;
create trigger captain_tables_stamp
  before insert or update on public.captain_tables
  for each row execute function public.captain_tables_stamp();

alter table public.captain_tables enable row level security;

drop policy if exists "staff read captain tables" on public.captain_tables;
create policy "staff read captain tables"
  on public.captain_tables for select
  to authenticated
  using (public.is_admin());

-- Managers assign anyone; a captain can only take a free table for
-- themselves or release their own. A table another captain picked today
-- can only be moved by a manager.
drop policy if exists "assign captain tables" on public.captain_tables;
create policy "assign captain tables"
  on public.captain_tables for insert
  to authenticated
  with check (
    public.current_admin_role() = 'manager'
    or (public.current_admin_role() = 'captain' and captain_id = auth.uid())
  );

drop policy if exists "reassign captain tables" on public.captain_tables;
create policy "reassign captain tables"
  on public.captain_tables for update
  to authenticated
  using (
    public.current_admin_role() = 'manager'
    or (
      public.current_admin_role() = 'captain'
      -- their own row, or a leftover pick from a previous day
      and (captain_id = auth.uid() or shift_date <> public.current_shift_date())
    )
  )
  with check (
    public.current_admin_role() = 'manager'
    or (public.current_admin_role() = 'captain' and captain_id = auth.uid())
  );

drop policy if exists "release captain tables" on public.captain_tables;
create policy "release captain tables"
  on public.captain_tables for delete
  to authenticated
  using (
    public.current_admin_role() = 'manager'
    or (public.current_admin_role() = 'captain' and captain_id = auth.uid())
  );

-- Today's picks with table label and captain name. Runs with the caller's
-- rights, so only staff (and the server's service role) see anything.
create or replace function public.todays_captain_tables()
returns table (table_id uuid, table_number text, captain_id uuid, captain_name text)
language sql
stable
security invoker
set search_path = public
as $$
  select ct.table_id, t.table_number, ct.captain_id,
         coalesce(nullif(btrim(a.name), ''), split_part(a.email, '@', 1))
  from public.captain_tables ct
  join public.tables t on t.id = ct.table_id
  join public.admin_users a on a.id = ct.captain_id
  where ct.shift_date = public.current_shift_date();
$$;

-- ── Captains only see their own tables ────────────────────────────────────
-- Managers and kitchen see every table's orders and requests; a captain
-- sees only the tables they picked today (none until they pick). Enforced
-- here, not just hidden in the app, so it holds for any request and for
-- Live Orders' realtime updates. Guests and the place_order() function
-- are not affected.
create or replace function public.staff_can_see_table(p_table_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select case public.current_admin_role()
    when 'manager' then true
    when 'kitchen' then true
    when 'captain' then exists (
      select 1 from public.captain_tables ct
      where ct.table_id = p_table_id
        and ct.captain_id = auth.uid()
        and ct.shift_date = public.current_shift_date()
    )
    else false
  end;
$$;

drop policy if exists "admins manage orders" on public.orders;
drop policy if exists "staff manage orders for their tables" on public.orders;
create policy "staff manage orders for their tables"
  on public.orders for all
  to authenticated
  using (public.is_admin() and public.staff_can_see_table(table_id))
  with check (public.is_admin() and public.staff_can_see_table(table_id));

drop policy if exists "admins manage order items" on public.order_items;
drop policy if exists "staff manage order items for their tables" on public.order_items;
create policy "staff manage order items for their tables"
  on public.order_items for all
  to authenticated
  using (
    public.is_admin()
    and exists (select 1 from public.orders o where o.id = order_id and public.staff_can_see_table(o.table_id))
  )
  with check (
    public.is_admin()
    and exists (select 1 from public.orders o where o.id = order_id and public.staff_can_see_table(o.table_id))
  );

drop policy if exists "admins manage service requests" on public.service_requests;
drop policy if exists "staff manage service requests for their tables" on public.service_requests;
create policy "staff manage service requests for their tables"
  on public.service_requests for all
  to authenticated
  using (public.is_admin() and public.staff_can_see_table(table_id))
  with check (public.is_admin() and public.staff_can_see_table(table_id));

-- Live Orders updates its "my tables" view the moment a pick changes.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'captain_tables'
  ) then
    alter publication supabase_realtime add table public.captain_tables;
  end if;
end;
$$;
