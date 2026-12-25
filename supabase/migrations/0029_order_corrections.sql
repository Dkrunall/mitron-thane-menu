-- Mitron Thane — 0029_order_corrections.sql
--
-- Staff can cancel an order, take a dish off it, or lower a quantity.
--
--  * Nothing is deleted: a cancelled line stays on the order, marked, and
--    no longer counts in totals or in the order's status. An order whose
--    lines are all cancelled is itself cancelled.
--  * correct_order() is all or nothing, and needs a reason. Managers can
--    correct anything they see; captains (their tables) and kitchen only
--    dishes that are not served yet.
--  * order_changes records every change: what, when, who and why. Staff
--    can read it; nobody can edit it from the app.
--
-- Run this whole file once in Supabase -> SQL Editor, BEFORE deploying the
-- app update that uses it. Needs 0027. Safe to run on the current app, and
-- to re-run.

begin;

alter table public.orders add column if not exists cancelled_at timestamptz;
alter table public.order_items add column if not exists cancelled_at timestamptz;

create table if not exists public.order_changes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  order_item_id uuid references public.order_items(id) on delete set null,
  table_number text not null,
  item_name text not null,
  from_quantity int not null,
  to_quantity int not null, -- 0 = cancelled
  reason text not null,
  changed_by uuid references public.admin_users(id) on delete set null,
  changed_by_name text not null,
  created_at timestamptz not null default now()
);

create index if not exists order_changes_order_id_idx on public.order_changes(order_id);

alter table public.order_changes enable row level security;
revoke all on public.order_changes from anon, authenticated;
grant select on public.order_changes to authenticated;

drop policy if exists "staff read order changes for their tables" on public.order_changes;
create policy "staff read order changes for their tables"
  on public.order_changes for select
  to authenticated
  using (
    public.is_admin()
    and exists (select 1 from public.orders o where o.id = order_id and public.staff_can_see_table(o.table_id))
  );

-- Same as 0011, but cancelled lines don't hold the order back, and an
-- order with nothing left on it is cancelled.
create or replace function public.sync_order_status_from_items()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  target_order_id uuid := coalesce(new.order_id, old.order_id);
  computed_status order_status;
begin
  -- order_status is declared placed < preparing < ready < served.
  select min(status) into computed_status
  from public.order_items
  where order_id = target_order_id and cancelled_at is null;

  if computed_status is null then
    update public.orders set cancelled_at = now()
    where id = target_order_id and cancelled_at is null;
  else
    update public.orders
    set status = computed_status,
        served_at = case when computed_status = 'served' then coalesce(served_at, now()) else null end
    where id = target_order_id
      and status is distinct from computed_status;
  end if;

  return null;
end;
$$;

drop trigger if exists order_items_sync_order_status on public.order_items;
create trigger order_items_sync_order_status
  after insert or update of status, cancelled_at on public.order_items
  for each row
  execute function public.sync_order_status_from_items();

-- p_items: [{"id": line, "from": quantity the person saw, "to": new quantity}]
-- Returns whether the whole order is now cancelled.
create or replace function public.correct_order(p_order_id uuid, p_items jsonb, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := public.current_admin_role();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_table_id uuid;
  v_table_number text;
  v_name text;
  v_asked int;
  v_ok int;
  v_cancelled boolean;
begin
  select o.table_id, t.table_number into v_table_id, v_table_number
  from orders o join tables t on t.id = o.table_id
  where o.id = p_order_id;

  if v_role is null or v_table_id is null or not public.staff_can_see_table(v_table_id) then
    raise exception 'not_allowed';
  end if;
  if length(v_reason) not between 2 and 200 then
    raise exception 'reason_needed';
  end if;

  select coalesce(nullif(btrim(name), ''), split_part(email, '@', 1)) into v_name
  from admin_users where id = auth.uid();

  -- Hold these lines so a status change or a second correction waits.
  perform 1 from order_items where order_id = p_order_id order by id for update;

  select count(*), count(distinct x.id) into v_asked, v_ok
  from jsonb_to_recordset(p_items) as x(id uuid, "from" int, "to" int);
  if v_asked = 0 or v_asked <> v_ok then
    raise exception 'bad_change';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as x(id uuid, "from" int, "to" int)
    where x."to" is null or x."from" is null or x."to" < 0 or x."to" >= x."from"
  ) then
    raise exception 'bad_change';
  end if;

  select count(*) into v_ok
  from jsonb_to_recordset(p_items) as x(id uuid, "from" int, "to" int)
  join order_items i on i.id = x.id
  where i.order_id = p_order_id and i.cancelled_at is null and i.quantity = x."from";
  if v_ok <> v_asked then
    raise exception 'order_changed';
  end if;

  if v_role <> 'manager' and exists (
    select 1 from jsonb_to_recordset(p_items) as x(id uuid)
    join order_items i on i.id = x.id where i.status = 'served'
  ) then
    raise exception 'already_served';
  end if;

  insert into order_changes (order_id, order_item_id, table_number, item_name, from_quantity, to_quantity, reason, changed_by, changed_by_name)
  select p_order_id, i.id, v_table_number,
         m.name || coalesce(' (' || v.label || ')', ''),
         x."from", x."to", v_reason, auth.uid(), v_name
  from jsonb_to_recordset(p_items) as x(id uuid, "from" int, "to" int)
  join order_items i on i.id = x.id
  join menu_items m on m.id = i.menu_item_id
  left join menu_item_variants v on v.id = i.variant_id;

  -- One statement, so the order's status is worked out once, from the
  -- final state. A cancelled line keeps its quantity for the record.
  update order_items i
  set quantity = case when x."to" = 0 then i.quantity else x."to" end,
      cancelled_at = case when x."to" = 0 then now() end
  from jsonb_to_recordset(p_items) as x(id uuid, "from" int, "to" int)
  where i.id = x.id;

  select cancelled_at is not null into v_cancelled from orders where id = p_order_id;

  perform public.ping_guests('guest-order:' || p_order_id);
  perform public.ping_guests('guest-orders:' || v_table_id);
  return v_cancelled;
end;
$$;

revoke all on function public.correct_order(uuid, jsonb, text) from public, anon;
grant execute on function public.correct_order(uuid, jsonb, text) to authenticated;

-- Same as 0027, without cancelled dishes and orders.
create or replace function public.table_running_total(p_order_id uuid)
returns table (total_amount numeric, order_count int)
language sql
security definer
set search_path = public
stable
as $$
  with this_order as (
    select table_id, created_at from orders where id = p_order_id
  ), nearby as (
    select o.id, o.created_at, o.cancelled_at,
           o.created_at - lag(o.created_at) over (order by o.created_at, o.id) > interval '90 minutes' as new_party
    from orders o join this_order t on o.table_id = t.table_id
    where o.created_at between t.created_at - interval '1 day' and t.created_at + interval '1 day'
  ), numbered as (
    select id, cancelled_at, count(*) filter (where new_party) over (order by created_at, id) as sitting
    from nearby
  ), mine as (
    select id from numbered
    where sitting = (select sitting from numbered where id = p_order_id) and cancelled_at is null
  )
  select coalesce(sum(oi.price_at_order * oi.quantity), 0), count(distinct m.id)::int
  from mine m left join order_items oi on oi.order_id = m.id and oi.cancelled_at is null;
$$;

-- Live Orders shows a notice when someone else changes an order.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'order_changes'
  ) then
    alter publication supabase_realtime add table public.order_changes;
  end if;
end;
$$;

commit;
