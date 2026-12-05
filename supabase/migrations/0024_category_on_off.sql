-- Mitron Thane — 0024_category_on_off.sql
--
-- Managers can switch a subcategory (Sushi, Tandoor, Beers...) off for the
-- night and back on. Switched-off subcategories disappear from the guest
-- menu and can't be ordered; nothing is deleted.
--
-- Run this whole file once in Supabase -> SQL Editor, BEFORE deploying the
-- app update that uses it. Safe to run on the current app, and to re-run.

alter table public.categories add column if not exists is_active boolean not null default true;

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

  -- Lock this order's cart lines (a second simultaneous tap waits here,
  -- then finds them gone and gets cart_empty instead of a duplicate order).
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

  -- A subcategory the manager has switched off (e.g. kitchen closed for
  -- the night) can't be ordered, even from a cart filled earlier.
  if exists (
    select 1
    from cart_items c
    join menu_items m on m.id = c.menu_item_id
    join categories cat on cat.id = m.category_id
    where c.id = any(p_cart_item_ids) and c.table_id = v_table_id
      and not cat.is_active
  ) then
    raise exception 'category_closed';
  end if;

  -- Every chosen add-on must still be offered for that dish.
  if exists (
    select 1
    from cart_items c
    join menu_items m on m.id = c.menu_item_id
    cross join lateral unnest(c.addon_ids) as chosen(id)
    where c.id = any(p_cart_item_ids) and c.table_id = v_table_id
      and not exists (
        select 1 from menu_addons ma
        where ma.id = chosen.id and (ma.category_id = m.category_id or ma.menu_item_id = m.id)
      )
  ) then
    raise exception 'addon_unavailable';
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

  insert into order_items (order_id, menu_item_id, variant_id, quantity, notes, price_at_order, addons)
  select v_order_id, c.menu_item_id, c.variant_id, c.quantity,
         nullif(btrim(c.notes), ''),
         coalesce(v.price, m.price) + coalesce(ad.total, 0),
         coalesce(ad.list, '[]'::jsonb)
  from cart_items c
  join menu_items m on m.id = c.menu_item_id
  left join menu_item_variants v on v.id = c.variant_id
  left join lateral (
    select sum(ma.price) as total,
           jsonb_agg(jsonb_build_object('label', ma.label, 'price', ma.price) order by ma.sort_order) as list
    from menu_addons ma
    where ma.id = any(c.addon_ids)
  ) ad on true
  where c.id = any(p_cart_item_ids) and c.table_id = v_table_id
  order by c.created_at;

  delete from cart_items
  where id = any(p_cart_item_ids) and table_id = v_table_id;

  return v_order_id;
end;
$$;
