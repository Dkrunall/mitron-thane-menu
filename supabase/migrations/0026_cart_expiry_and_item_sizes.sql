-- Mitron Thane — 0026_cart_expiry_and_item_sizes.sql
--
-- 1. Leftover carts. Items a party never sent stayed in the table's shared
--    cart forever, so the next guests saw (and could order) them. Now a
--    cart nobody has touched for 90 minutes (the same gap the app already
--    uses for "a new party is at this table") is hidden, and is deleted
--    when the next guest adds something.
-- 2. Sizes (30ml / Bottle...). Editing an item used to delete and recreate
--    its sizes, which fails once one has been ordered. Now sizes are
--    changed in place; a removed size that was ordered before is switched
--    off instead of deleted, so order history keeps its name.
--
-- Run this whole file once in Supabase -> SQL Editor, BEFORE deploying the
-- app update that uses it. Safe to run on the current app, and to re-run.

begin;

-- ── 1. Leftover carts ───────────────────────────────────────────────────

-- The whole cart ages together: a line added early in the evening stays
-- for as long as anyone at the table is still changing the cart.
create or replace function public.cart_is_live(p_table_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from public.cart_items
    where table_id = p_table_id and updated_at > now() - interval '90 minutes'
  );
$$;

grant execute on function public.cart_is_live(uuid) to anon, authenticated;

create or replace function public.cart_items_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and not public.cart_is_live(new.table_id) then
    delete from cart_items where table_id = new.table_id;
  end if;
  -- Server time, not the phone's: a phone with a wrong clock must not make
  -- a cart expire early or never.
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists cart_items_touch on public.cart_items;
create trigger cart_items_touch
  before insert or update on public.cart_items
  for each row execute function public.cart_items_touch();

drop policy if exists "public can read cart items" on public.cart_items;
create policy "public can read cart items"
  on public.cart_items for select
  to anon
  using (
    exists (select 1 from public.tables t where t.id = cart_items.table_id and t.is_active)
    and public.cart_is_live(table_id)
  );

-- ── 2. Item sizes ───────────────────────────────────────────────────────

alter table public.menu_item_variants
  add column if not exists is_active boolean not null default true;

-- Makes an item's sizes exactly p_sizes ([{id?, label, price}], in order),
-- all or nothing. Runs with the caller's rights: only managers can write.
create or replace function public.save_item_sizes(p_item_id uuid, p_sizes jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_size jsonb;
  v_pos int := 0;
  v_id uuid;
  v_keep uuid[] := '{}';
begin
  if not public.is_manager() then
    raise exception 'not_manager';
  end if;

  for v_size in select value from jsonb_array_elements(p_sizes) loop
    -- By id; or, for a newly typed size, by name (brings back a size that
    -- was switched off earlier instead of making a second one).
    v_id := null;
    select id into v_id
    from menu_item_variants
    where menu_item_id = p_item_id
      and id <> all(v_keep)
      and (id = (v_size->>'id')::uuid
           or (v_size->>'id' is null and lower(btrim(label)) = lower(btrim(v_size->>'label'))))
    order by is_active desc
    limit 1;

    if v_id is null then
      insert into menu_item_variants (menu_item_id, label, price, sort_order)
      values (p_item_id, btrim(v_size->>'label'), (v_size->>'price')::numeric, v_pos)
      returning id into v_id;
    else
      update menu_item_variants
      set label = btrim(v_size->>'label'), price = (v_size->>'price')::numeric,
          sort_order = v_pos, is_active = true
      where id = v_id;
    end if;
    v_keep := v_keep || v_id;
    v_pos := v_pos + 1;
  end loop;

  update menu_item_variants v
  set is_active = false
  where v.menu_item_id = p_item_id and v.id <> all(v_keep)
    and exists (select 1 from order_items oi where oi.variant_id = v.id);

  delete from menu_item_variants v
  where v.menu_item_id = p_item_id and v.id <> all(v_keep)
    and not exists (select 1 from order_items oi where oi.variant_id = v.id);
end;
$$;

revoke all on function public.save_item_sizes(uuid, jsonb) from public, anon;
grant execute on function public.save_item_sizes(uuid, jsonb) to authenticated;

-- Same as 0024, plus: a size that was switched off can't be ordered.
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
           or (c.variant_id is not null and (v.id is null or v.menu_item_id <> m.id or not v.is_active)))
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

commit;
