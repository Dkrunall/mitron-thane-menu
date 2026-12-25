-- Mitron Thane — 0027_guest_access_functions.sql
--
-- Groundwork for 0028, which stops the public key (in every guest's
-- browser) from reading every order. This file only adds things:
--
--  * guest_table_id() / guest_order_id(): which table or order a guest's
--    request is about. The app sends them as request headers.
--  * table_running_total(): the "table so far" amount, worked out here so
--    guests don't need to read the table's other orders.
--  * "Something changed" pings for guest phones over Realtime. They carry
--    no data; the phone then re-reads what it's allowed to see. (Realtime's
--    database-change feed can't be limited to one guest's order.)
--
-- Run this whole file once in Supabase -> SQL Editor, after 0026 and BEFORE
-- deploying the app update that uses it. Safe to re-run.

begin;

create or replace function public.guest_table_id()
returns uuid
language sql
security definer
set search_path = public
stable
as $$
  select id from public.tables
  where table_number = nullif(current_setting('request.headers', true), '')::json ->> 'x-guest-table';
$$;

create or replace function public.guest_order_id()
returns uuid
language sql
stable
as $$
  select case when h ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then h::uuid end
  from (select nullif(current_setting('request.headers', true), '')::json ->> 'x-guest-order' as h) x;
$$;

grant execute on function public.guest_table_id() to anon, authenticated;
grant execute on function public.guest_order_id() to anon, authenticated;

-- Total of the sitting this order belongs to: the table's orders around it
-- with no gap over 90 minutes (same rule as src/lib/sittings.ts). Needs a
-- real order id, which only that table's guests have.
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
    select o.id, o.created_at,
           o.created_at - lag(o.created_at) over (order by o.created_at, o.id) > interval '90 minutes' as new_party
    from orders o join this_order t on o.table_id = t.table_id
    where o.created_at between t.created_at - interval '1 day' and t.created_at + interval '1 day'
  ), numbered as (
    select id, count(*) filter (where new_party) over (order by created_at, id) as sitting
    from nearby
  ), mine as (
    select id from numbered where sitting = (select sitting from numbered where id = p_order_id)
  )
  select coalesce(sum(oi.price_at_order * oi.quantity), 0), count(distinct m.id)::int
  from mine m left join order_items oi on oi.order_id = m.id;
$$;

revoke all on function public.table_running_total(uuid) from public;
grant execute on function public.table_running_total(uuid) to anon, authenticated;

-- ── Pings ───────────────────────────────────────────────────────────────

create or replace function public.ping_guests(p_topic text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', p_topic, false);
exception when others then
  -- Live updates are extra (phones also check every few seconds); they must
  -- never block an order.
  raise warning 'ping_guests failed: %', sqlerrm;
end;
$$;

revoke all on function public.ping_guests(text) from public, anon, authenticated;

-- Once per statement and table, not per row. TG_ARGV[0] = topic prefix.
create or replace function public.ping_guest_tables()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table_id uuid;
begin
  for v_table_id in select distinct table_id from changed_rows loop
    perform public.ping_guests(tg_argv[0] || ':' || v_table_id);
  end loop;
  return null;
end;
$$;

create or replace function public.ping_guest_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.ping_guests('guest-order:' || new.id);
  return null;
end;
$$;

drop trigger if exists ping_cart_insert on public.cart_items;
create trigger ping_cart_insert after insert on public.cart_items
  referencing new table as changed_rows
  for each statement execute function public.ping_guest_tables('guest-cart');
drop trigger if exists ping_cart_update on public.cart_items;
create trigger ping_cart_update after update on public.cart_items
  referencing new table as changed_rows
  for each statement execute function public.ping_guest_tables('guest-cart');
drop trigger if exists ping_cart_delete on public.cart_items;
create trigger ping_cart_delete after delete on public.cart_items
  referencing old table as changed_rows
  for each statement execute function public.ping_guest_tables('guest-cart');

drop trigger if exists ping_requests_insert on public.service_requests;
create trigger ping_requests_insert after insert on public.service_requests
  referencing new table as changed_rows
  for each statement execute function public.ping_guest_tables('guest-requests');
drop trigger if exists ping_requests_update on public.service_requests;
create trigger ping_requests_update after update on public.service_requests
  referencing new table as changed_rows
  for each statement execute function public.ping_guest_tables('guest-requests');

drop trigger if exists ping_table_orders on public.orders;
create trigger ping_table_orders after insert on public.orders
  referencing new table as changed_rows
  for each statement execute function public.ping_guest_tables('guest-orders');
drop trigger if exists ping_order_status on public.orders;
create trigger ping_order_status after update on public.orders
  for each row when (old.status is distinct from new.status)
  execute function public.ping_guest_order();

commit;
