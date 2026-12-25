-- Mitron Thane — 0028_lock_down_guest_access.sql
--
-- Until now the public key in every guest's browser could list every
-- order, order line, rating, cart and service request in the restaurant,
-- and change or empty every table's cart in one go. Now a guest's request
-- only sees:
--   * the one order whose id it names (ids are random and unguessable);
--   * the cart and service requests of the one table it names.
-- Staff access is unchanged.
--
-- What this does not stop: table names (M1, D2...) are not secret, so
-- someone who names a table can still use that table's cart. Closing that
-- needs a secret in each printed QR code.
--
-- Run this whole file once in Supabase -> SQL Editor, AFTER the app update
-- that goes with 0027 is live, and outside service hours: order pages still
-- open from before that update stop updating until they're reloaded.
-- Safe to re-run.

begin;

drop policy if exists "anon can read orders" on public.orders;
drop policy if exists "guests read their order" on public.orders;
create policy "guests read their order"
  on public.orders for select
  to anon
  using (id = (select public.guest_order_id()));

drop policy if exists "anon can read order items" on public.order_items;
drop policy if exists "guests read their order items" on public.order_items;
create policy "guests read their order items"
  on public.order_items for select
  to anon
  using (order_id = (select public.guest_order_id()));

drop policy if exists "anon can read feedback" on public.order_feedback;
drop policy if exists "guests read their feedback" on public.order_feedback;
create policy "guests read their feedback"
  on public.order_feedback for select
  to anon
  using (order_id = (select public.guest_order_id()));

-- "anon can submit feedback for served orders" and "anon can subscribe to
-- push for an existing order" look the order up with the guest's own
-- rights, so the first policy above already limits both to their order.

drop policy if exists "public can read cart items" on public.cart_items;
drop policy if exists "public can add cart items for active tables" on public.cart_items;
drop policy if exists "public can update cart items" on public.cart_items;
drop policy if exists "public can delete cart items" on public.cart_items;
drop policy if exists "guests read their table cart" on public.cart_items;
drop policy if exists "guests add to their table cart" on public.cart_items;
drop policy if exists "guests change their table cart" on public.cart_items;
drop policy if exists "guests remove from their table cart" on public.cart_items;

create policy "guests read their table cart"
  on public.cart_items for select
  to anon
  using (
    table_id = (select public.guest_table_id())
    and exists (select 1 from public.tables t where t.id = table_id and t.is_active)
    and public.cart_is_live(table_id)
  );

create policy "guests add to their table cart"
  on public.cart_items for insert
  to anon
  with check (
    table_id = (select public.guest_table_id())
    and exists (select 1 from public.tables t where t.id = table_id and t.is_active)
  );

create policy "guests change their table cart"
  on public.cart_items for update
  to anon
  using (table_id = (select public.guest_table_id()))
  with check (table_id = (select public.guest_table_id()));

create policy "guests remove from their table cart"
  on public.cart_items for delete
  to anon
  using (table_id = (select public.guest_table_id()));

drop policy if exists "anon can read service requests" on public.service_requests;
drop policy if exists "anon can create service requests for active tables" on public.service_requests;
drop policy if exists "guests read their table requests" on public.service_requests;
drop policy if exists "guests create requests for their table" on public.service_requests;

create policy "guests read their table requests"
  on public.service_requests for select
  to anon
  using (table_id = (select public.guest_table_id()));

create policy "guests create requests for their table"
  on public.service_requests for insert
  to anon
  with check (
    table_id = (select public.guest_table_id())
    and exists (select 1 from public.tables t where t.id = table_id and t.is_active)
  );

commit;
