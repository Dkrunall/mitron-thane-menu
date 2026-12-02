-- Mitron Thane — QR table ordering
-- 0021_food_menu_pdf.sql: the food menu as printed in the outlet's menu book
-- ("250804_MITRON_Food Menu Book_A4 Rev-4.pdf").
--
-- 1. Allergens become a real column (menu_items.allergens), set from the
--    PDF's allergen icons: Gluten, Dairy, Nuts, Soya, Mushroom, Sesame, Egg,
--    Fish, Shellfish.
-- 2. Add-ons (menu_addons): extras a guest can tick on a dish, e.g. Soups &
--    Salad "+ Chicken 50 / + Seafood 100". An add-on belongs to a whole
--    category or to one dish. The cart keeps the chosen add-ons
--    (cart_items.addon_ids) and every order line records what was added
--    (order_items.addons) with the price included in price_at_order.
-- 3. place_order() prices add-ons from menu_addons itself, so a guest can't
--    set their own add-on price.
-- 4. Every food dish's description, veg / non-veg mark and allergens set
--    word for word from the PDF; the PDF's add-ons created.
--
-- Run this whole file once in Supabase -> SQL Editor, BEFORE deploying the
-- app update that uses it. Safe for the current app (it only adds).

begin;

-- ── 1. allergens ──────────────────────────────────────────────────────────
alter table public.menu_items
  add column if not exists allergens text[] not null default '{}';

-- ── 2. add-ons ────────────────────────────────────────────────────────────
create table if not exists public.menu_addons (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references public.categories(id) on delete cascade,
  menu_item_id uuid references public.menu_items(id) on delete cascade,
  label text not null,
  price numeric(10,2) not null check (price >= 0),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  -- belongs to exactly one: a whole category, or one dish
  check ((category_id is null) <> (menu_item_id is null))
);

create index if not exists menu_addons_category_id_idx on public.menu_addons(category_id);
create index if not exists menu_addons_menu_item_id_idx on public.menu_addons(menu_item_id);

alter table public.menu_addons enable row level security;

drop policy if exists "public can read menu addons" on public.menu_addons;
create policy "public can read menu addons"
  on public.menu_addons for select
  to anon, authenticated
  using (true);

drop policy if exists "admins manage menu addons" on public.menu_addons;
create policy "admins manage menu addons"
  on public.menu_addons for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

alter table public.cart_items
  add column if not exists addon_ids uuid[] not null default '{}';
-- "Chicken, Seafood" — shown on every phone at the table without a lookup.
alter table public.cart_items
  add column if not exists addon_labels text not null default '';

-- [{"label": "Chicken", "price": 50}, ...] as charged on this order line.
alter table public.order_items
  add column if not exists addons jsonb not null default '[]'::jsonb;

-- ── 3. place_order() with add-ons ─────────────────────────────────────────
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

revoke all on function public.place_order(text, uuid[]) from public;
grant execute on function public.place_order(text, uuid[]) to anon, authenticated;

-- ── 4. food menu data from the PDF ────────────────────────────────────────
update public.menu_items set description = 'Spicy noodle soup flavoured with coconut milk, lemongrass and mint', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = '16c55e69-192e-4e18-b41f-55bdf87651ac';  -- Singapore Laksa
update public.menu_items set description = 'Mildly-spiced thick soup with glass noodles, spinach, tomato and mushroom garnished with roasted garlic and coriander', dietary_type = 'veg'::dietary_type, allergens = array['Soya', 'Mushroom']::text[] where id = 'c1525a83-bcf8-4284-ac8b-2d88bec899b1';  -- Beijing Soup
update public.menu_items set description = 'Broccoli cream soup with slivered almonds and goat''s cheese', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts']::text[] where id = '3e473ffd-b37a-481d-b7fd-6014f79917f8';  -- Broccoli & Almond
update public.menu_items set description = 'Assorted mushroom, fresh black truffle, truffle oil, garlic and chives, served with sesame lavash', dietary_type = 'veg'::dietary_type, allergens = array['Mushroom', 'Dairy', 'Gluten', 'Sesame']::text[] where id = 'ebd9812e-55f2-47b3-bfdc-ed8524239efa';  -- Truffle Mushroom Soup
update public.menu_items set description = 'Creamy asparagus broth infused with truffle lime, spiked with blackpepper & finished with fresh avocado & cilantro', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Mushroom']::text[] where id = 'e2cd9290-d551-4da6-9208-26411e8887a5';  -- Avocado & Asparagus Soup
update public.menu_items set description = 'Classic raw papaya tangy spicy salad with roasted peanuts, beans and cherry tomatoes', dietary_type = 'veg'::dietary_type, allergens = array['Nuts']::text[] where id = '839da247-4e22-4916-984d-77883185feb0';  -- Som Tom Salad
update public.menu_items set description = 'Thinly sliced lotus stem, chilli, ginger, coriander, vinegar,seasame oil and olive oil', dietary_type = 'veg'::dietary_type, allergens = array['Sesame']::text[] where id = '0a894c55-2824-413d-8ea0-9af5f1af9cc7';  -- Crunchy Lotus Root Salad
update public.menu_items set description = 'Tomato, honeydew melon, figs, basil, mint, onion, rustic basil pesto with burrata cheese', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = '527a08b4-bd43-4fff-a8a6-9f93129a0a1e';  -- Burrata Salad
update public.menu_items set description = 'Avocado, tri colour quinoa, tabbouleh, candid walnut, mascarpone and black aged garlic dressing, garnished with sunflower seeds', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = 'd9300390-e231-4e2f-a6bd-77e8b2638dc0';  -- Quinoa & Avocado Salad
update public.menu_items set description = 'Romaine, ice berg, sundried tomato, green olive, capers, croutons and shaved parmesan cheese', dietary_type = null, allergens = array['Dairy', 'Gluten']::text[] where id = '37d50ae5-a1a7-4ab2-a011-63ad497fff3a';  -- Caesar Salad (Veg / Chicken / Prawns)
update public.menu_items set description = 'Fermented sourdough toast slice, cream cheese, avocado slice, lemon, olive oil & seeds', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Nuts']::text[] where id = 'cd103986-709d-4d12-8677-aafea38bfa96';  -- Avocado On Sourdough Toast
update public.menu_items set description = 'Freshly baked milky bun, toasted with herb garlic butter Add Cheese INR- 100', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'bd667f61-4cea-4e46-9c49-b0aa235fe1a0';  -- Herb Garlic Bun
update public.menu_items set description = 'Savory blend of creamy cottage cheese and cream cheese, layered in a soft Japanese-style sandwich for a rich, umami-packed bite', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'a1bc180c-c6c1-47d5-b4f3-d39ef08a876c';  -- Cottage Cheese & Cheddar Sando
update public.menu_items set description = '8pieces of mini burgers, cocktail sauce, cheese slice', dietary_type = null, allergens = array['Gluten', 'Dairy']::text[] where id = '6465fce8-8128-4f8a-b131-d9ba1d47bab9';  -- Micro Burgers (Veg / Chicken)
update public.menu_items set description = 'Scrambled egg paired with melted cheese, layered in soft bread for a perfectly balanced, savory-sweet Japanese sandwich', dietary_type = 'egg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Egg']::text[] where id = '4900244d-eeeb-40a7-afc6-7616f59b370d';  -- Scrambled Egg & Cheese Sando
update public.menu_items set description = 'Tender Japanese-style pulled chicken with spicy gochujang and creamy mayo, packed into a sandwich bursting with bold, creamy, spicy and tangy flavors', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '3d2c6d13-06e8-45de-b207-a8cf2dec9834';  -- Pulled Chicken Sando
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Sesame', 'Soya']::text[] where id = 'f98c5450-364d-4ecd-8419-96ae97084cb3';  -- Japanese Edamame Salted / Spicy
update public.menu_items set description = 'Tossed in cheese powder & chilli basil lime seasoning', dietary_type = 'veg'::dietary_type, allergens = array['Gluten']::text[] where id = 'c8daf534-b501-46d5-bc65-aecfb9cc02e7';  -- Crispy Lotus Chips
update public.menu_items set description = 'Assorted fried papad with dips', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'a67b794c-311b-4bd6-8aa5-a47309f1d3a1';  -- Papad Basket
update public.menu_items set description = 'Classic corn and Jalapenos cheese balls with dips', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'f2ec0cae-b58b-4af2-a3da-d8fcd6fec2ad';  -- Jalapeno Cheese Balls
update public.menu_items set description = 'Loaded fries with pico de gallo, guacamole, tomato salsa, sour cream and cheese sauce', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = '5f47239a-25e1-4450-80bf-b05593d9b19a';  -- Tex Mex Fries
update public.menu_items set description = 'Potato fries, parsley served with signature dip', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'a6394490-73ad-4df0-8542-e9808458c505';  -- French Fries (Salted / Peri Peri / Truffle / Cheesy)
update public.menu_items set description = 'Crispy potato patty stuffed with spiced yellow chana dal, topped with sweet yoghurt, mint and tamarind chutney', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = '094cce39-ba7a-40d4-b535-39319078677f';  -- Aloo Tikki Ki Chaat
update public.menu_items set description = 'Served with cheese & cheese sauce tomato salsa, sour cream and guacamole', dietary_type = null, allergens = array['Dairy', 'Gluten']::text[] where id = 'be2604fd-8b1d-496f-a4e7-6276f06d6c76';  -- Refried Bean Nachos (Veg / Chicken)
update public.menu_items set description = 'Fries topped with tender pulled bbq chicken, cheddar cheese, creamy slaw and cilantro', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'f5acb1fb-a728-4a74-9131-958a09e2fb85';  -- Pulled BBQ Chicken Fries
update public.menu_items set description = 'Chicken lollipop tossed in umami sauce', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Sesame']::text[] where id = 'eabbe0dc-aaa4-4bb0-af34-92b58a30c08d';  -- Jawa Chicken Lollipop
update public.menu_items set description = 'Tempura battered fried chicken poppers with spiced mayo', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '379a7bb7-b857-4102-9915-82203f9a302d';  -- Indo-Asian Chicken Popcorn
update public.menu_items set description = 'Chicken tikka, onion, coriander, cucumber, lemon and chat masala spices finished with papdi and yellow sev', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '4112c3ea-d260-4d1d-acea-a325ca747b6c';  -- Murgh Tikka Chaat
update public.menu_items set description = 'Deep fried prawns in garlic, ginger, ajwain, chilli powder in Bengal gram batter', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Gluten', 'Shellfish']::text[] where id = '6720aadf-397e-4a98-ad2b-8769f7f3a198';  -- Prawns Koliwada
update public.menu_items set description = 'Uramaki style sushi roll stuffed with Tempura fried enoki & shitake mushroom, topped with spicy aioli and quinoa crisp', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Mushroom']::text[] where id = '7011f379-533b-4b5a-b232-2610b8296405';  -- Truffle Enoki Roll
update public.menu_items set description = 'Avocado tempura rolled and topped with tanuki flakes & avocado guacamole', dietary_type = 'veg'::dietary_type, allergens = array['Gluten']::text[] where id = '54d3dc61-8046-47da-8994-ce309c2e4d82';  -- Mexican Avocado Roll
update public.menu_items set description = 'Uramaki style roll with tempura vegetables, topped with namjin dressing, tanuki flakes and dehydrated spinach', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Soya']::text[] where id = '86e8f137-0196-4056-88bc-9fdd60a907d8';  -- Crispy Veg Maki
update public.menu_items set description = 'Avocado tempura, chilli mayo and epic seasoning', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Sesame']::text[] where id = '9f7a6175-6da3-4f43-850a-1afcd4c07334';  -- Crispy Avocado Roll
update public.menu_items set description = 'Fresh avocado and cream cheese', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = '23c2f88e-0867-4d3f-b5a7-ec4b668042c3';  -- Avocado & Cream Cheese
update public.menu_items set description = 'Tempura fried asparagus, cream cheese, tanuki flakes and kimchi aioli', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Mushroom']::text[] where id = 'ded1557d-9914-429e-8051-87ce39ca1dfe';  -- Asparagus Tempura Roll
update public.menu_items set description = 'Tuna fish, cucumber, cream cheese, tanuki flakes topped with truffle tuna tartare', dietary_type = 'seafood'::dietary_type, allergens = array['Gluten', 'Mushroom']::text[] where id = '3b31e46a-1a71-4a23-9e3b-a71776a5959f';  -- Spicy Tuna Truffle
update public.menu_items set description = 'Uramaki style sushi rolled with salmon tartare, topped with salmon carpaccio and spicy aioli flamed', dietary_type = 'seafood'::dietary_type, allergens = array['Fish']::text[] where id = '8b7f76e8-ce65-4b03-84c4-6d680a80aff1';  -- Aburi Salmon Roll
update public.menu_items set description = 'Uramaki style sushi filled with cucumber, avocado and crab sticks, orange tobiko', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Shellfish']::text[] where id = '81dabdc5-5dfb-45e5-8356-c1dad3d7bfc5';  -- Crab California Roll
update public.menu_items set description = 'Slice of salmon, avocado & cream cheese wrapped in nori sheet and sushi rice', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Fish']::text[] where id = '50ec15e1-f06b-464f-af4c-82c17be39e79';  -- Salmon Cream Cheese Roll
update public.menu_items set description = 'Tempura fried prawns, sprinkled with shichimi powder and kimchi mayonnaise', dietary_type = 'seafood'::dietary_type, allergens = array['Gluten', 'Shellfish']::text[] where id = 'eaf38ba7-7e7b-4ce5-b6a8-2a6a31080cb3';  -- Spicy Prawn Tempura Roll
update public.menu_items set description = 'Assorted chef’s choice 21 pcs of maki roll and nigiri', dietary_type = null, allergens = array['Dairy']::text[] where id = '7b731fe6-c6b4-4263-a746-a558a5f19edf';  -- Assorted Matrix (Veg / Non-Veg)
update public.menu_items set description = 'Assorted chef’s choice 29 pcs of maki roll and nigiri', dietary_type = null, allergens = array['Dairy']::text[] where id = '915e681d-fc77-4f78-ae69-985bb88113ae';  -- Sushi Boat (Veg / Non-Veg)
update public.menu_items set description = 'Steamed and pan-seared gyoza filled with broccoli, water chestnuts, cream cheese & pine nuts', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy', 'Nuts']::text[] where id = '0140371c-5687-4861-b357-ebe90cd652b5';  -- Broccoli Cream Cheese & Pinenuts
update public.menu_items set description = 'Water chestnuts, celery, lotus root and American corn wrapped in gyoza skin', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Nuts']::text[] where id = 'af6fe9df-3f9b-4713-91a5-2e77038ab15c';  -- Vegetables Shanghai
update public.menu_items set description = 'A translucent dumpling with carrot, celery, water chestnuts, black fungus and corn', dietary_type = 'veg'::dietary_type, allergens = array['Mushroom', 'Gluten', 'Nuts']::text[] where id = 'df709ca5-6113-4f1e-bd1e-889b6d712734';  -- Crystal Vegetable
update public.menu_items set description = 'Cheese, mushroom, water chestnuts, chilli, sesame oil, wrapped in Translucent dumpling with chilli oil', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts', 'Mushroom']::text[] where id = 'bb68d3ad-6355-4d17-9d1b-a9f4456e685e';  -- Cheese And Chilli Oil
update public.menu_items set description = 'Sweet corn, asparagus, water chestnut, broccoli, salt, sugar, aromatic powder, potato starch, sesame oil, peri-peri powder, with transparent dough', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Nuts', 'Sesame']::text[] where id = '58473dcb-cbf7-44f6-b5ba-233ed1a7b3b8';  -- Spiced Aspargus & Corn Dumpling
update public.menu_items set description = 'A translucent dumpling with edamame, water chestnuts and truffle oil', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts', 'Mushroom']::text[] where id = 'fa86c49c-4037-4d02-b4e5-21f0c81a4534';  -- Edamame Truffle
update public.menu_items set description = 'Duet of shiitake & oyster mushroom in thai chilli paste and cream cheese with tobanjan paste wrapped in fermented lotus flour bun', dietary_type = 'veg'::dietary_type, allergens = array['Mushroom', 'Dairy', 'Gluten']::text[] where id = '8f1f872b-1699-4059-81d2-250695112967';  -- Truffle Mushroom Bao
update public.menu_items set description = 'Chicken wrapped in crunchy rice flour sheet served with spicy Cantonese soy sauce', dietary_type = null, allergens = array['Gluten', 'Soya']::text[] where id = '179a0210-7fc2-4c7c-87a8-1ac406581443';  -- Cheung Fun Steam / Crispy (Veg / Chicken / Prawns)
update public.menu_items set description = 'Red lotus flour boa with various proteins, japanese cucumber, spicy aioli & leeks', dietary_type = null, allergens = array['Gluten', 'Soya', 'Dairy']::text[] where id = 'f7729711-605d-4875-b8e3-e94d18c10a5b';  -- Open Faced Bao (Chilli Paneer / Chilli Chicken / Prawns n Chives)
update public.menu_items set description = 'Soupy Dumplings', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten']::text[] where id = '3bbd9344-7f32-46eb-b380-5624b75d7bb1';  -- Xiao Long Bao Chicken
update public.menu_items set description = 'Minced prawn and chicken marinated in sesame oil, Japanese spice and fresh chilli wrapped in a transparent dough served with homemade umami sauce', dietary_type = 'seafood'::dietary_type, allergens = array['Gluten', 'Shellfish', 'Sesame']::text[] where id = 'fda49d03-b40b-4072-8aca-ace6b84618c3';  -- Chicken & Prawns Poached Peking Dumpling
update public.menu_items set description = 'Minced chicken marinated in sesame oil and Japanese spice wrapped in gyoza skin and pan grilled', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Sesame']::text[] where id = '6fda0f5f-5528-4f04-bf35-9745df9f3dfd';  -- Shanghai Chicken Dumpling
update public.menu_items set description = 'Pan seared steamed chicken dumpling', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten']::text[] where id = 'c9e3bae6-e3fe-40ba-8a04-bd7efabdbade';  -- Chicken Gyoza
update public.menu_items set description = 'Marinated mince chicken with black pepper sauce wrapped with blue pea infused translucent dough', dietary_type = 'non_veg'::dietary_type, allergens = array['Sesame']::text[] where id = '639cc68c-2522-4374-9ef4-32e7dbeac170';  -- Singaporean Black Pepper
update public.menu_items set description = 'Spiced mince chicken in red lotus dough, steamed & pan-seared serve with spicy tomato chutney', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '2afde0f6-c80e-4a79-8b03-f9a6275ee18f';  -- Chicken Kothey Dumpling
update public.menu_items set description = 'A translucent dumpling filled with minced prawns marinated with Chinese flower chives & sesame oil', dietary_type = 'seafood'::dietary_type, allergens = array['Gluten', 'Dairy', 'Shellfish', 'Sesame']::text[] where id = 'cc4b2d44-cbff-45dc-8508-0a78d3698b1c';  -- Prawn N Chives Dimsum
update public.menu_items set description = 'Marinated mince prawns rolled in spinach steam to perfection, serve with black bean sauce', dietary_type = 'seafood'::dietary_type, allergens = array['Sesame', 'Shellfish']::text[] where id = '800c3c93-889c-4805-a8ec-fc0348ca922c';  -- Prawns Spinach Roll
update public.menu_items set description = 'Fresh prawns seasoned with celery and thai bird eye chilli, sesame oil wrapped to perfection in delicate rice paper sheet', dietary_type = 'seafood'::dietary_type, allergens = array['Shellfish', 'Sesame']::text[] where id = '2e479d6d-a5e2-4f97-96c3-47ab67fc6bc3';  -- Prawns Rice Paper Roll
update public.menu_items set description = 'White fish in fragnant curry, red chilli, sesame oil wrapped in transculent dough serve on a bed of curried sauce', dietary_type = 'seafood'::dietary_type, allergens = array['Fish', 'Dairy']::text[] where id = 'cb34f963-29dd-4540-9f17-50ba0dfb4342';  -- Curried White Fish Dumpling
update public.menu_items set description = 'Basket of 3 types of dim sum 9pieces', dietary_type = null, allergens = array['Gluten']::text[] where id = 'd998024c-90a4-47ae-a848-53597bcbb599';  -- Assorted Steam Dimsum Basket (Veg / Non-Veg)
update public.menu_items set description = 'San Marzano tomato sauce, mozzarella, buffalo mozzarella, basil and olive oil', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = '0eafb575-7b08-4c92-8e54-163923aaa0db';  -- Classic Margherita
update public.menu_items set description = 'San Marzano tomato sauce, zucchini, bell pepper, corn, cherry tomato & mozzarella', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = '5930af21-3944-499e-8e36-72a4ed7a5191';  -- Veg Delight
update public.menu_items set description = 'Pesto and San Marzano tomato sauce, buttom mushroom, broccoli, green & black olive, basil, mozzarella and olive oil', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy', 'Mushroom', 'Nuts']::text[] where id = 'ba957aa2-544f-40a1-8912-ccd7e92292bb';  -- Garden Fresh Pizza
update public.menu_items set description = 'San Marzano tomato sauce, mozzarella, buffalo mozzarella, cheese spread, basil and olive oil', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = 'e1324f3c-bf56-4343-a8da-ba9b568d2c5c';  -- Double Cheese Margherita
update public.menu_items set description = 'Marinara sauce, fresh burrata, parmesan, crush pesto, rucola and olive oil', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts']::text[] where id = '81f7ab16-497d-4ad1-9a61-ef539066ad8e';  -- Burrata Pizza
update public.menu_items set description = 'Tomato and barbeque sauce, mozzarella, fresh mozzarella, parmesan and yellow cheddar with arugula', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = 'bc5ffb1a-1d8a-40e1-b704-e99aec545fbb';  -- Quattro Formaggi
update public.menu_items set description = 'San Marzano tomato sauce, assorted mushrooms, fresh truffle, truffle oil, goat cheese and mozzarella', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy', 'Mushroom']::text[] where id = '027ce675-7568-4c87-889f-6afa96a0b34d';  -- Funghi Truffle Mushroom
update public.menu_items set description = 'Homemade makhani sauce, paneer tikka, fried onion and coriander', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = 'c41bafb2-dcd9-40a4-96e9-459049aa20df';  -- Indian Treat
update public.menu_items set description = 'Homemade makhani sauce, chicken tikka, fried onion and coriander', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = '13e7cc73-64e0-4110-a790-5b4c6f6f30ce';  -- Charcoal Chicken
update public.menu_items set description = 'Tomato and bbq sauce,mozzarella, pan toss bbq chicken, chilli flakes, parsley and olive oil', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = '3bb0b223-f232-4a01-acd7-3402de902b91';  -- Spicy BBQ Chicken Pizza
update public.menu_items set description = 'Italian San Marzano tomato sauce, mozzarella, grilled chicken, chicken sausages, chicken tikka, chicken pepperoni, parsley and olive oil', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = '6ffb03c8-8c55-40f1-9d35-44eb04ed8ab0';  -- Chicken Overload Pizza
update public.menu_items set description = 'San Marzano tomato sauce, mozzarella, paprika and chicken pepperoni olive oil', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = '88fe5471-e330-4e15-b3b9-b86e91de877b';  -- Spicy Chicken Pepperoni
update public.menu_items set description = 'Gluten free house made semolina pasta Spinach, ricotta cheese filled ravioli in tomato cream sauce', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'c1fb8942-03ed-4c95-b5b6-c7023131b98a';  -- Spinach Ricotta Ravioli
update public.menu_items set description = 'Tomato concasse, cooking cream, assorted vegetables and parmesan cheese', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '72e80fd2-2ea3-492a-8977-f8f4ff8e41c0';  -- Penne Mama Rossa
update public.menu_items set description = 'Elbow cut macaroni in cheesy white sauce with gratinated yellow cheddar', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'eab588a5-2b0b-4b81-9ee4-e35a30095f50';  -- Mac N Cheese
update public.menu_items set description = 'Garlic, paprika, olive oil with kalamata olives and capers', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '35c48b0e-8438-440d-8d18-a35ddf33ccb7';  -- Spaghetti Aglio-Olio Peproncino
update public.menu_items set description = 'Homemade linguine pasta in creamy basil pesto with crushed pistachio and burrata', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts']::text[] where id = 'edae2b6a-51b5-4a79-b15a-bf2eeb533f89';  -- Linguine Pistachio Burrata
update public.menu_items set description = 'Penne pasta in creamy porcini mushroom sauce, parsley and parmesan', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Mushroom']::text[] where id = 'e2eb99b1-b558-48c4-adcd-262c9d213c50';  -- Penne Alla Porcini
update public.menu_items set description = 'Red, yellow and green pepper, pink pepper corn, green peas, eggplant in spicy tomato sauce and parmesan', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'c371b9c2-5175-4bf5-80a3-ae97ae95411b';  -- Four Peppers Risotto
update public.menu_items set description = 'Crisp gyoza style taco stuffed with tempura fried edamame & avocado, finished with bold gochujang mayo, topped with corn scallion kimchi', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '85b3cafd-e9cd-4cae-abd9-c6925e0a7efc';  -- Avocado & Edamame Tacos
update public.menu_items set description = 'Thai herbs infused rock corn ball with onion, thai bird eye chilli, cilantro serve with curried mayo', dietary_type = 'veg'::dietary_type, allergens = array['Gluten']::text[] where id = 'b1b05737-f5c8-403f-892e-00b49c18648b';  -- Rock Corn Tempura Ball
update public.menu_items set description = 'Serve with herbed pita, pickled root vegetable, roasted broccoli and truffle oil', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Mushroom']::text[] where id = 'ed510c89-1bb4-43ae-841e-c3ae8b7c8f2c';  -- Classic Hummus
update public.menu_items set description = 'Pita bread, lavash, falafal, baba ghanoush, flavoured hummus, muhammara, tabouleh, cheese olive mix and dried fruits', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts', 'Sesame']::text[] where id = 'ef177662-18c2-4e2c-9c5a-282bdcac96db';  -- Mezze Platter
update public.menu_items set description = 'Cajun rubbed crispy chicken with honey mustard sauce', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten']::text[] where id = '6f15c4fe-44eb-4b51-a41b-3619ed00e328';  -- Tender Chicken Crispy
update public.menu_items set description = 'Buttermilk-soaked peri peri marinated wings with chilli, garlic and chives', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy']::text[] where id = '4ed7ac4d-4719-4342-a841-60c715aefdaa';  -- Grilled Peri-Peri Wings
update public.menu_items set description = 'Crispy nori sheet cups, chilli butter garlic crab and lime', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Shellfish']::text[] where id = 'e01e0d57-c3bb-477f-97e2-0871fd5c934d';  -- Nori Crisp & Crab
update public.menu_items set description = 'Gluten free soft shell, montary jack cheese, pulled birria lamb, guacamole', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '4f735e5f-dc8f-4d2a-a44f-738981346bc6';  -- Lamb Birria Tacos
update public.menu_items set description = 'Slow cooked pulled lamb, black sesame, chimmichuri', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Sesame']::text[] where id = '546bcb32-1e94-4188-b93d-c06e597c7858';  -- Sesame Lamb Croquette
update public.menu_items set description = 'A spicy paneer deep fried and tossed with chilli, garlic, peppers, spring onion and bold soy sauce', dietary_type = 'veg'::dietary_type, allergens = array['Soya']::text[] where id = 'e0f9c6fe-95c1-4c83-b160-3a21a73f1a85';  -- Paneer Chilli
update public.menu_items set description = 'Deep fried cottage cheese tossed in peppery BBQ sauce', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Soya']::text[] where id = 'bc16b426-3748-421b-a7d4-6886eafe746f';  -- Asian BBQ Cottage Cheese
update public.menu_items set description = 'Thai lotus root tossed in barbeque sauce, devil chilli and plum sauce', dietary_type = 'veg'::dietary_type, allergens = array['Gluten']::text[] where id = 'eddd604b-74b9-449c-9d19-0a36bb9905c7';  -- Crispy Lotus Stem
update public.menu_items set description = 'Crispy fried silken tofu tossed in homemade mountain chilli sauce', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Soya']::text[] where id = '73f70ccb-aa85-48a5-aff1-2f94bf5f265d';  -- Mountain Chilli Tofu
update public.menu_items set description = 'Crispy corn & water chestnuts tossed in homemade sweet and sour sauce, crackling spinach', dietary_type = 'veg'::dietary_type, allergens = array['Soya']::text[] where id = '404db502-5391-4913-8487-73fe6678f2ea';  -- Crackling Spinach, Corn & Chestnut
update public.menu_items set description = 'Rice cake with turnip, carrot, celery and daikon topped with Kim yum sauce', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Mushroom']::text[] where id = '867d826a-09ca-4ceb-a454-51f2558c4597';  -- Turnip Cake
update public.menu_items set description = 'Crispy fried mushroom wok tossed with garlic, red chilli, basil leaf, Thai chilli paste finished with lime', dietary_type = 'veg'::dietary_type, allergens = array['Mushroom', 'Soya']::text[] where id = '9cf511a2-6374-48bf-91c9-1b977a8fad54';  -- Mushroom & Babycorn Thai Chilli Basil
update public.menu_items set description = 'Potato wedges wok tossed in homemade kung pao sauce', dietary_type = 'veg'::dietary_type, allergens = array['Soya', 'Nuts']::text[] where id = 'e40c83db-7f30-432e-aa2d-3deb87f233b5';  -- Kung Pao Potato Wedges
update public.menu_items set description = 'A spicy chicken or prawns deep fried and tossed with chilli, garlic, peppers, spring onion and bold soy sauces', dietary_type = 'non_veg'::dietary_type, allergens = array['Soya']::text[] where id = 'f803cfce-31be-4ee4-8493-1ba58ee1add9';  -- Asian Chilli (Chicken / Prawns)
update public.menu_items set description = 'Bursting with the bold flavors of coconut, lemongrass and Thai spices', dietary_type = 'non_veg'::dietary_type, allergens = array['Nuts']::text[] where id = '6c3285da-25b9-4e5d-bde6-fc469f6a0a04';  -- Grilled Chicken Skewers
update public.menu_items set description = 'Dark soy, sichuan peppercorn and roasted garlic flavored chicken', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten', 'Soya']::text[] where id = '98b99c73-0fe1-4a9b-b654-456be18b50d9';  -- Black Garlic Chicken
update public.menu_items set description = 'Deep fried chicken tossed in garlic, ginger and thai bird eye chilli', dietary_type = 'non_veg'::dietary_type, allergens = array['Gluten']::text[] where id = 'f07121b9-1406-4df8-86ef-086b6066af3e';  -- Tiger Chilli Chicken
update public.menu_items set description = 'Sichuan pepper infused chicken skewers wok tossed with garlic, Thai chilli and chef special sauce finished with whiskey', dietary_type = 'non_veg'::dietary_type, allergens = array['Soya']::text[] where id = '7b7bbd60-4670-47aa-8dc5-22313c60bb02';  -- Fire Roasted Mandarin Whiskey Chicken
update public.menu_items set description = 'Crispy fried calamari tossed in curry leaf, dried red chilli, crushed pepper, candied ginger, capers and roasted garlic finished with cooking wine', dietary_type = 'seafood'::dietary_type, allergens = array['Sesame', 'Soya', 'Fish']::text[] where id = 'e2ec316c-919a-4da6-ad15-1b9a02376a32';  -- Curry Leaf Peppered Calamari
update public.menu_items set description = 'Deep fried prawn tossed in dry red chilli, fried garlic, five spice powder and spring onion', dietary_type = 'seafood'::dietary_type, allergens = array['Gluten', 'Sesame']::text[] where id = '150a6568-a336-48b5-96cd-e0d26dbfbab3';  -- Chilli Tempura Prawns
update public.menu_items set description = 'Slice lamb wok tossed with fresh corriander, cumin and chillies', dietary_type = 'non_veg'::dietary_type, allergens = array['Soya']::text[] where id = 'f247bc96-1706-4c55-a416-2907a89a7a11';  -- Xinjiang Lamb
update public.menu_items set description = 'Deep fried river sole fish, bell pepper & chilli paste tossed in oyster sauce', dietary_type = 'seafood'::dietary_type, allergens = array['Gluten', 'Fish']::text[] where id = '35253af4-98e7-4e9d-80f9-25d58ba6a9fe';  -- Pan Fried Chilli Fish
update public.menu_items set description = 'Crispy fried prawns wok tossed with butter, fried garlic, bell pepper, scallion and seasoning (Alcohol Contain)', dietary_type = 'seafood'::dietary_type, allergens = array['Soya', 'Shellfish']::text[] where id = '2d65d685-450b-415f-8ae0-b1943d029a13';  -- Salt N Pepper Prawns
update public.menu_items set description = 'Mini aloo kulcha serve with makhani dip', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Dairy']::text[] where id = 'c1c577b8-b407-4422-a4da-fc3adcb70af6';  -- Tafftan
update public.menu_items set description = 'Malai paneer marinated with hung curd, kashmiri chilli paste mustard oil and indian spices', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'cc307bca-f4d8-462f-9145-b7d71d9ddae1';  -- Tandoori Paneer Tikka
update public.menu_items set description = 'Edamame, green peas, cheese, onions, garlic, ginger, green chilli, fresh coriander, garam masala, skewered and grilled to perfection', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'e66a78f0-93f6-42e7-a74e-a31cf1af9e41';  -- Edamame & Peas Seekh
update public.menu_items set description = 'Mushroom stuffed with cheese, spinach coriander, chilli marinated with hung curd, saffron, mustard oil and Indian spices', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Mushroom']::text[] where id = 'cd1cf954-4455-45a2-9b30-fb01a0ea6025';  -- Bharwan Mushroom
update public.menu_items set description = 'Soya chaap soaked in butter milk and marinated with pickled hung curd, cooked in tandoor', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Soya']::text[] where id = '15d6fba3-940f-4edc-ae95-6d9a7b4c26d0';  -- Achari Soya Chaap
update public.menu_items set description = 'Cottage cheese rolled with cheese marinated with thecha flavored hung curd, mustard oil and Indian spices', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'b2d5e1a8-34db-4ccc-a4cb-2d7269451979';  -- Paneer Chimichuri
update public.menu_items set description = 'Minced mix vegetables tikki with indian spices, cooked in ghee', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = '1d88b4cf-fbe8-414b-ba08-d0bb1f03a91d';  -- Veg Shammi Kebab
update public.menu_items set description = 'Broccoli marinated in hung curd, cashew paste indian spices garnished with almond flakes', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = 'f56aed66-5eb3-4859-a6b0-64d0034a4586';  -- Tandoori Badami Broccoli
update public.menu_items set description = 'Khamiri roti topped with mughlai style boti kebab', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '23dc7c4c-827a-46d2-9593-2670e83ba9bb';  -- Laziz Boti (Chicken / Mutton)
update public.menu_items set description = 'Chicken thigh boneless, marinated in thecha masala, hung curd, mustard oil and Indian spices', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = 'ba7ee065-0956-4793-95d0-0db57a465836';  -- Murgh Thecha Kebab
update public.menu_items set description = 'Chicken thigh boneless marinated with hung curd, kashmiri chilli paste, mustard oil and Indian spices', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy']::text[] where id = '1d4e447d-4531-4881-83e0-59f4e003e828';  -- Tandoori Chicken Tikka
update public.menu_items set description = 'Chicken supreme stuffed with cheese & chilli, marinated with yellow chilli powder hung curd, cashew paste & indian spices', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = '8cb8b760-aaa7-468f-a482-549ae6852baf';  -- Cheese Chilli Murgh
update public.menu_items set description = 'Juicy chicken chunks marinated in cashew paste, black pepper, hung curd, garlic, ginger, lemon juice, cooked in tandoor', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = 'b5f9af43-ac25-4ca8-814d-47d80cd351f9';  -- Kalimiri Chicken Tikka
update public.menu_items set description = 'Chicken drumsticks marinated with hung curd, kashmiri chilli paste, mustard oil and Indian spices', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'f23e7a4f-39f6-4577-a1de-dad7485b628b';  -- Tandoori Chicken Drumsticks
update public.menu_items set description = 'King prawns marinated in choice of masala', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Shellfish']::text[] where id = 'ab2adb9a-4bfb-480b-bb6f-293769bda3d2';  -- Tandoori Prawns (Angara / Lahsooni)
update public.menu_items set description = 'Minced spiced lamb with aromatic indian spices, cooked in clay oven', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'f4684aa9-4cd6-41cb-b3f2-7cec30af2eb4';  -- Gosht Seekh Kebab
update public.menu_items set description = 'Rawas marinated with hung curd, kashmiri chilli paste, mustard oil and Indian spices', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Fish']::text[] where id = 'dd62b9c3-946a-45d1-a39b-3f0648276fa2';  -- Tandoori Mahi Tikka
update public.menu_items set description = 'Chef choice a selection of 20 delicious kebab pieces with accompaniment', dietary_type = null, allergens = array['Dairy']::text[] where id = '8f722c3c-a20c-4622-8cc5-211fba52b1f3';  -- Tandoori Platter (Veg / Non-Veg)
update public.menu_items set description = 'Zucchini, baby corn, shitake, lotus stem, chinese cabbage, cherry tomato and tofu wok tossed in teriyaki sauce', dietary_type = 'veg'::dietary_type, allergens = array['Soya']::text[] where id = '7fdc46a5-a472-4d29-8ae0-312e177db6a0';  -- Teriyaki Exotic Vegetables
update public.menu_items set description = 'Sauteed pokchoy topped with corn & water chestnut in creamy butter garlic sauce', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = 'acdccfa2-f5a2-445b-8dad-b2fb1bc8ba58';  -- Braised Waterchestnut, Corn & Pokchoy
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Soya']::text[] where id = 'd0b16bf9-7790-480f-ad7b-20264f6fad89';  -- Paneer In Choice Of Sauce (Manchurian / Kung Pao / Hunan / Thai Chilli Basil)
update public.menu_items set description = 'Authentic Thai curry served with steam rice', dietary_type = null, allergens = '{}'::text[] where id = '2e05310e-d247-459c-9f07-fbb12f38e82e';  -- Thai Curry Red / Green (Veg / Chicken / Seafood)
update public.menu_items set description = 'Slow cooked curry in rich blend of, onion cumin, red chilli paste, coconut cream and signature spices, served with steam rice', dietary_type = null, allergens = array['Dairy']::text[] where id = 'ec271672-e59a-4890-a431-960351183d68';  -- Sri Lankan Curry (Veg / Chicken / Seafood)
update public.menu_items set description = null, dietary_type = 'non_veg'::dietary_type, allergens = array['Soya', 'Sesame']::text[] where id = '8b394228-3940-48a6-b415-0be6e69dbb97';  -- Chicken In Choice Of Sauce (Manchurian / Kung Pao / Hunan / Thai Chilli Basil)
update public.menu_items set description = 'Tiger prawns wok tossed with garlic, dried red chilli, scallion and crispy chilli sauce, finished with sesame oil', dietary_type = 'seafood'::dietary_type, allergens = array['Shellfish', 'Soya', 'Sesame']::text[] where id = '509da88d-311e-4f84-a778-f10be66c4049';  -- Sichuan Style Crispy Prawns
update public.menu_items set description = 'Twice cooked lamb enhanced with a star anise and dark soy sauce with fresh green onion and dried chilli', dietary_type = 'non_veg'::dietary_type, allergens = array['Soya']::text[] where id = 'dbac871e-aa95-4453-8799-4bfe4e7a2fe0';  -- Hainanese Roast Lamb
update public.menu_items set description = 'Garlic, ginger and black bean marinated steam chicken / River Sole topped with Smoky superior sauce finished with fresh coriander', dietary_type = 'non_veg'::dietary_type, allergens = array['Soya', 'Sesame']::text[] where id = 'f852b4c1-cca2-4c9c-87c9-23121185ac56';  -- Steamed Chicken / River Sole In Smoky Superior Soy
update public.menu_items set description = 'Wok-tossed noodles in a fragrant homemade coriander sauce, finished with a medley of exotic vegetables', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Soya', 'Sesame']::text[] where id = '3e006e36-2da0-49ba-aa7e-2236d6010bff';  -- Coriander Pot Noodles
update public.menu_items set description = 'Fragrant rice cooked in a pot with exotic veggies and Chinese five blend spice infused gravy', dietary_type = 'veg'::dietary_type, allergens = array['Soya']::text[] where id = '25150109-17e2-4665-8101-aaa4817d8d99';  -- Classic Pot Rice
update public.menu_items set description = 'Wok tossed fried rice, classic chinese chilli sauce with paneer', dietary_type = 'veg'::dietary_type, allergens = array['Soya', 'Dairy']::text[] where id = 'c4a0d8d6-aa54-4d6e-a900-53bdd8ef957a';  -- Asian Chilli Bowl Paneer
update public.menu_items set description = 'Stir fried Hakka noodle with chilli teriyaki sauce and exotic veg', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Soya']::text[] where id = '333e84d7-41b1-4fc4-9d00-0e0c5d1ccae8';  -- Hakka Noodles Bowl
update public.menu_items set description = 'Indo-asian Schezwan fried rice along with Schezwan gravy', dietary_type = 'veg'::dietary_type, allergens = array['Soya']::text[] where id = '94837189-51ab-408e-8663-09a6744b965b';  -- Triple Schezwan Fried Rice
update public.menu_items set description = 'Wok tossed fried rice along with manchurian gravy', dietary_type = 'veg'::dietary_type, allergens = array['Gluten', 'Soya']::text[] where id = '699f6f17-ee52-4c8a-99b2-50e85c31cb31';  -- Indo-Asian Manchurian Meal
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = '{}'::text[] where id = '694e8825-16a6-4c07-a880-5c072bd34747';  -- Steamed Basmati Rice
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = '{}'::text[] where id = '7940518d-1e97-44ce-b1dc-4d438e0e9a60';  -- Steamed Jasmine Rice
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'ba71c969-fd65-4a30-9b34-defeef55812e';  -- Burnt Garlic Fried Rice
update public.menu_items set description = 'Steam basmati rice wok tossed with garlic, red chilli, crispy chilli sauce', dietary_type = 'veg'::dietary_type, allergens = array['Soya']::text[] where id = '414a9bb0-4e7a-41de-b3a6-424017ef42ce';  -- Crispy Chilli Garlic Fried Rice
update public.menu_items set description = 'Classic Chinese style stir fry noodle with vegetables, soy sauce and scallion', dietary_type = 'veg'::dietary_type, allergens = array['Gluten']::text[] where id = '5811887a-3b99-4f40-b3d9-e4900a24e74a';  -- Hakka Noodles
update public.menu_items set description = 'Stir fried noodle tossed with garlic, fresh red chilli, coriander, mushroom oyster sauce, sweet soya sauce with tangy and spicy sauce', dietary_type = 'veg'::dietary_type, allergens = array['Soya', 'Gluten']::text[] where id = '8343976d-eb2a-4272-8f92-593439e8b2a9';  -- Bang Bang Noodles
update public.menu_items set description = 'Rice noodle tossed with chinese cabbage, pokchoy, beansprouts, red and yellow capsicum flavored with tamarind and peanuts', dietary_type = 'non_veg'::dietary_type, allergens = array['Soya', 'Nuts']::text[] where id = '5d4a6235-9cf7-46a1-a8d1-df85ac678d14';  -- Pad Thai Noodles
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = '7d1e81ba-06c0-45cc-92b1-2f49424ecc6f';  -- Dal Makhani
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'fdf2bc03-0517-434d-993a-39cfdc641825';  -- Yellow Dal Tadka
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = '8e5578dc-4839-4f40-899f-c6af7c9fdb60';  -- Plain / Achari Dal Khichdi
update public.menu_items set description = 'Vegetables cooked in spinach puree, garlic, onion, tomato with indian spices', dietary_type = 'veg'::dietary_type, allergens = array['Gluten']::text[] where id = 'd841cd16-5ac7-47ed-aae4-a19ee6ef9146';  -- Subzi Diwani Handi
update public.menu_items set description = 'Kofta made from paneer & nuts delicately spiced & cooked in rich aromatic tomato based gravy finished with cream and subtle saffron', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts']::text[] where id = '446f203e-34c1-4eb9-9375-7c66118ab4b8';  -- Gulnar Kofta
update public.menu_items set description = 'Basmati rice cooked and dum with onion tomato masala and Indian spices', dietary_type = null, allergens = array['Dairy']::text[] where id = '012dba37-99cd-4d77-af0a-d064fa09a082';  -- Dum Biryani (Veg / Chicken / Mutton)
update public.menu_items set description = 'Paneer or tender chicken or mutton cooked with bell peppers, onions, tomatoes, garlic ginger, and traditional kadhai spices in a rich aromatic gravy', dietary_type = null, allergens = array['Dairy', 'Nuts']::text[] where id = '4adb8870-4d5d-4650-ba9c-6f92b4195d3c';  -- Kadhai Masala (Paneer / Chicken / Mutton)
update public.menu_items set description = 'Paneer tikka or chicken tikka cooked in a creamy tomato-onion gravy with garlic, ginger, fenugreek and aromatic spices', dietary_type = null, allergens = array['Dairy', 'Nuts']::text[] where id = 'a457c2cc-f5ea-4388-8896-73f3bf1ff50b';  -- Tikka Masala (Paneer / Chicken)
update public.menu_items set description = 'Chicken tikka cooked in creamy tomato & fenugreek gravy, finished with butter', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'd60a7374-b8ad-41bc-b05c-460d96d48085';  -- Butter Chicken
update public.menu_items set description = 'Slow-cooked tender chicken or mutton in a fragrant, spiced bone marrow gravy with ginger, garlic, whole spices and a hint of red chilli', dietary_type = 'non_veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'ae36fd1a-0421-466f-a61e-1fa2dc4dc9b4';  -- Nihari (Chicken / Mutton)
update public.menu_items set description = 'Mutton pieces stir-fried with black pepper, onions, garlic, ginger, curry leaves and aromatic South-Indian spices', dietary_type = 'non_veg'::dietary_type, allergens = '{}'::text[] where id = 'da7b013b-9395-473a-80f1-062005259de5';  -- Mutton Pepper Fry Masala
update public.menu_items set description = 'Grilled chicken breast, lemon-jalapeno pilaf, mash potato and mushroom pepper corn jus', dietary_type = 'non_veg'::dietary_type, allergens = array['Mushroom', 'Dairy']::text[] where id = '10a179b4-9923-4269-ba73-30f71c7e58a3';  -- Herbed Grilled Chicken
update public.menu_items set description = 'Fettucini pasta, mushroom, mamarossa and crispy chicken', dietary_type = 'non_veg'::dietary_type, allergens = array['Mushroom', 'Dairy', 'Gluten']::text[] where id = 'dc9adad7-da9a-4396-8ec8-aabdb8dbb571';  -- Fettucini Chicken Schnitzel
update public.menu_items set description = 'Norwegian salmon, mushroom, spinach and green emulsion', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Fish']::text[] where id = '42a577d6-4a5d-4447-bcd7-354a38232622';  -- Beurre Blanc Grilled Salmon
update public.menu_items set description = 'Grilled basa, tomato quinoa, vegetables and café de paris sauce', dietary_type = 'seafood'::dietary_type, allergens = array['Dairy', 'Fish']::text[] where id = 'aa1e9753-cd21-4451-9bab-fc9473926f61';  -- Fish Café De Paris
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'ece98dba-1d37-4dac-87f1-811dfb932e67';  -- Naan (Plain / Butter Garlic / Cheese)
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '88c83cc8-90a9-4bf0-9f6a-3e8439baa261';  -- Cheese Chilli Naan
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'edbdae42-680f-4f81-aed2-3c0ed10ec462';  -- Kulcha (Plain / Aloo / Paneer)
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'fbde9cb2-ef78-4d9f-8a61-43e974329a5c';  -- Chur Chur Paratha
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = '90307209-a0d1-4b31-83e1-1d929db507f0';  -- Tandoori Roti (Plain / Butter)
update public.menu_items set description = null, dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Gluten']::text[] where id = 'cadb85bc-cbe6-4981-b157-f216b51fcc40';  -- Khamiri Roti (Plain / Butter)
update public.menu_items set description = 'Delicate sponge soaked in a saffron based rich milk, layered with saffron mousse and served with pistachio and fragrant rose petals.', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts', 'Gluten']::text[] where id = 'e786d9f5-4c33-4fcb-bcb4-8cf27c94cb1b';  -- Saffron Tres Leches
update public.menu_items set description = 'Light coconut mousse with coconut water and malai jelly, encased in dark chocolate and served with vanilla bean ice cream and almond crumble', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts']::text[] where id = 'b57d663a-5999-4101-aa07-fceb7eff6fe6';  -- The Coconut
update public.menu_items set description = 'Velvety dark chocolate mousse with a luscious molten boozy center, served with chocolate soil and berries', dietary_type = 'veg'::dietary_type, allergens = array['Dairy']::text[] where id = 'b53d5603-b2d5-47e2-a1b2-e8a4f72f417c';  -- Chocolate Pebble
update public.menu_items set description = 'Warm sticky date pudding drenched in buttery toffee sauce, served with citrus marmalade and vanilla bean ice cream and almond soil', dietary_type = 'veg'::dietary_type, allergens = array['Dairy', 'Nuts', 'Gluten']::text[] where id = '8cdea801-9981-4f2e-9889-ead5cd845452';  -- Date Toffee Pudding
update public.menu_items set description = 'With Nutella, flavoured whipped cream berry compote, mix berries, organic honey and dusted sugar', dietary_type = 'egg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Egg']::text[] where id = '6e1efe24-8107-404c-b77c-8f1d407af58d';  -- French Toast
update public.menu_items set description = 'Espresso and rum-soaked sponge layered with airy mascarpone mousse, served with cocoa dust and a dramatic pull-me-up pour', dietary_type = 'egg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Egg']::text[] where id = 'ccd6fb25-04d5-4120-8a7a-c5b2bb3e373b';  -- Pull Me Up Tiramisu
update public.menu_items set description = 'Crisp almond tart shell filled with smooth lemon curd, paired with mascarpone mousse, torched meringue and almond brittle', dietary_type = 'egg'::dietary_type, allergens = array['Dairy', 'Gluten', 'Nuts', 'Egg']::text[] where id = 'f29c09f5-89ef-449c-b63e-e316aed0ccd8';  -- Lemon Tart
update public.menu_items set description = 'Healthy delicate crêpes layered with dark chocolate mousse, served warm with rich chocolate sauce', dietary_type = 'egg'::dietary_type, allergens = array['Dairy', 'Egg']::text[] where id = 'a180b071-2c48-4c12-a037-03bdae184014';  -- Sugarfree Signature Crêpe

insert into public.menu_addons (category_id, label, price, sort_order) select '9742f0a1-4ae6-4f08-9185-5718230ffd51', 'Chicken', 50, 0 where not exists (select 1 from public.menu_addons where category_id = '9742f0a1-4ae6-4f08-9185-5718230ffd51' and label = 'Chicken');  -- Soups & Salad
insert into public.menu_addons (category_id, label, price, sort_order) select '9742f0a1-4ae6-4f08-9185-5718230ffd51', 'Seafood', 100, 1 where not exists (select 1 from public.menu_addons where category_id = '9742f0a1-4ae6-4f08-9185-5718230ffd51' and label = 'Seafood');  -- Soups & Salad
insert into public.menu_addons (menu_item_id, label, price, sort_order) select 'bd667f61-4cea-4e46-9c49-b0aa235fe1a0', 'Cheese', 100, 0 where not exists (select 1 from public.menu_addons where menu_item_id = 'bd667f61-4cea-4e46-9c49-b0aa235fe1a0' and label = 'Cheese');  -- Herb Garlic Bun
insert into public.menu_addons (category_id, label, price, sort_order) select 'b3e218c2-84bf-495c-a8c4-3cfa97946149', 'Chicken', 110, 0 where not exists (select 1 from public.menu_addons where category_id = 'b3e218c2-84bf-495c-a8c4-3cfa97946149' and label = 'Chicken');  -- Pasta & Risotto
insert into public.menu_addons (category_id, label, price, sort_order) select 'b3e218c2-84bf-495c-a8c4-3cfa97946149', 'Prawns', 170, 1 where not exists (select 1 from public.menu_addons where category_id = 'b3e218c2-84bf-495c-a8c4-3cfa97946149' and label = 'Prawns');  -- Pasta & Risotto
insert into public.menu_addons (category_id, label, price, sort_order) select '88b07b12-05da-4b4c-8c20-343e10ff959e', 'Chicken', 80, 0 where not exists (select 1 from public.menu_addons where category_id = '88b07b12-05da-4b4c-8c20-343e10ff959e' and label = 'Chicken');  -- Indo Chinese Bowls
insert into public.menu_addons (category_id, label, price, sort_order) select '88b07b12-05da-4b4c-8c20-343e10ff959e', 'Seafood', 130, 1 where not exists (select 1 from public.menu_addons where category_id = '88b07b12-05da-4b4c-8c20-343e10ff959e' and label = 'Seafood');  -- Indo Chinese Bowls
insert into public.menu_addons (category_id, label, price, sort_order) select '24977a03-ba84-4943-9e71-59e8f9753309', 'Egg', 50, 0 where not exists (select 1 from public.menu_addons where category_id = '24977a03-ba84-4943-9e71-59e8f9753309' and label = 'Egg');  -- Rice & Noodles
insert into public.menu_addons (category_id, label, price, sort_order) select '24977a03-ba84-4943-9e71-59e8f9753309', 'Chicken', 80, 1 where not exists (select 1 from public.menu_addons where category_id = '24977a03-ba84-4943-9e71-59e8f9753309' and label = 'Chicken');  -- Rice & Noodles
insert into public.menu_addons (category_id, label, price, sort_order) select '24977a03-ba84-4943-9e71-59e8f9753309', 'Seafood', 130, 2 where not exists (select 1 from public.menu_addons where category_id = '24977a03-ba84-4943-9e71-59e8f9753309' and label = 'Seafood');  -- Rice & Noodles

commit;
