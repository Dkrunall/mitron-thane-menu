-- "Brunch" main category becomes "Extras": table-side requests guests can
-- order at no charge (ice, straws, plates, cutlery, sheesha...).
-- Already applied to the live database on 2026-12-03; kept here as a record.
-- Safe to re-run.

update public.categories
   set name = 'Extras', section = 'Extras'
 where id = '6c01452d-6b6c-4427-ae46-29786e9aa7df';

-- The old Sunday Brunch Buffet item (never ordered) is removed.
delete from public.menu_items m
 where m.id = '5b52e437-2e00-40f6-8902-0d4a39ed66d5'
   and not exists (select 1 from public.order_items oi where oi.menu_item_id = m.id);

insert into public.menu_items (category_id, name, price, is_alcoholic, is_available, sort_order)
select '6c01452d-6b6c-4427-ae46-29786e9aa7df', x.name, 0, false, true, x.ord - 1
  from unnest(array[
    'Ice Cube','Straw','Glass','Shot Glass','Lime Slice','Orange Slice','Lime Wedge',
    'Tomato Ketchup','Green Chutney','Dinner Plates','Quarter Plates','Tissue Paper',
    'Spoon','Fork','Knife','Ashtray','Lighter','Sheesha Coal','Sheesha Order'
  ]) with ordinality as x(name, ord)
 where not exists (
   select 1 from public.menu_items m
    where m.category_id = '6c01452d-6b6c-4427-ae46-29786e9aa7df' and m.name = x.name
 );
