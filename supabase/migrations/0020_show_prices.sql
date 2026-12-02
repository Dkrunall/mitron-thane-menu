-- Mitron Thane — QR table ordering
-- 0020_show_prices.sql: "Show prices to customers" switch (Admin -> Menu
-- Items). Only hides prices on the customer screens; every price stays in
-- the menu and orders are still priced and billed as before.
--
-- Run this whole file once in Supabase -> SQL Editor.

alter table public.app_settings
  add column if not exists show_prices boolean not null default true;
