-- Mitron Thane — QR table ordering
-- 0018_place_order_rpc.sql: guests can no longer write orders directly.
--
-- Before: the public (anon) key — which every customer's browser has — was
-- allowed to INSERT into orders and order_items. placeOrder() priced items
-- correctly, but anyone calling the database directly could add lines at
-- any price (e.g. 0) to any order at any table, including served ones.
--
-- Now: the only way to create an order is place_order(), which builds it
-- from the table's own shared cart rows and takes every price from
-- menu_items / menu_item_variants itself. Calling it directly gains nothing
-- over using the app. The anon INSERT policies are dropped.
--
-- Run this whole file once in Supabase -> SQL Editor, AFTER the app update
-- that calls place_order() is live (the app falls back to the old path
-- until this function exists).

begin;

create or replace function public.place_order(p_table_number text, p_cart_item_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table_id uuid;
  v_order_id uuid;
  v_active_menu text;
  v_line_count int;
begin
  select id into v_table_id
  from tables
  where table_number = p_table_number and is_active;
  if v_table_id is null then
    raise exception 'table_unavailable';
  end if;

  -- Lock this order's cart lines. If two guests tap "Send Order" at the
  -- same moment, the second waits here, then finds the lines already gone
  -- (deleted below) and gets cart_empty instead of a duplicate order.
  perform 1 from cart_items
  where id = any(p_cart_item_ids) and table_id = v_table_id
  for update;

  select count(*) into v_line_count
  from cart_items
  where id = any(p_cart_item_ids) and table_id = v_table_id;
  if v_line_count = 0 then
    raise exception 'cart_empty';
  end if;

  if exists (
    select 1
    from cart_items c
    join menu_items m on m.id = c.menu_item_id
    left join menu_item_variants v on v.id = c.variant_id
    where c.id = any(p_cart_item_ids) and c.table_id = v_table_id
      and (not m.is_available
           or (c.variant_id is not null and (v.id is null or v.menu_item_id <> m.id)))
  ) then
    raise exception 'item_unavailable';
  end if;

  select case when coalesce(max(party_menu_enabled::int), 0) = 1 then 'party' else 'all_day' end
  into v_active_menu
  from app_settings
  where id;

  if exists (
    select 1
    from cart_items c
    join menu_items m on m.id = c.menu_item_id
    join categories cat on cat.id = m.category_id
    where c.id = any(p_cart_item_ids) and c.table_id = v_table_id
      and cat.beverage_menu is not null
      and cat.beverage_menu <> v_active_menu
  ) then
    raise exception 'menu_changed';
  end if;

  insert into orders (table_id) values (v_table_id) returning id into v_order_id;

  insert into order_items (order_id, menu_item_id, variant_id, quantity, notes, price_at_order)
  select v_order_id, c.menu_item_id, c.variant_id, c.quantity,
         nullif(btrim(c.notes), ''),
         coalesce(v.price, m.price)
  from cart_items c
  join menu_items m on m.id = c.menu_item_id
  left join menu_item_variants v on v.id = c.variant_id
  where c.id = any(p_cart_item_ids) and c.table_id = v_table_id
  order by c.created_at;

  delete from cart_items
  where id = any(p_cart_item_ids) and table_id = v_table_id;

  return v_order_id;
end;
$$;

revoke all on function public.place_order(text, uuid[]) from public;
grant execute on function public.place_order(text, uuid[]) to anon, authenticated;

-- Guests no longer insert orders / order lines themselves.
drop policy if exists "anon can place orders for active tables" on public.orders;
drop policy if exists "anon can insert order items for their order" on public.order_items;

commit;
