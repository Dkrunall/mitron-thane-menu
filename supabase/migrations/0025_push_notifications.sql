-- Mitron Thane — 0025_push_notifications.sql
--
-- Production staff alerts on top of the existing Web Push (0013 guests,
-- 0017 staff devices):
--
--  * staff_push_subscriptions gets device details (name, last seen, last
--    delivered, failure count) for the Alerts page's device list.
--  * Staff only see and remove their own devices; managers see and remove
--    everyone's. Registering a device goes through register_staff_device(),
--    which moves a shared phone to whoever signed in last, so the previous
--    person stops getting that phone's alerts.
--  * forget_push_device(): the sign-in page calls it, so a phone that was
--    signed out (or whose session ran out) stops getting staff alerts.
--  * rotate_push_endpoint(): the service worker calls it when the browser
--    replaces a device's push address, so alerts keep arriving.
--  * staff_notification_prefs: each person picks which alerts they get.
--  * notification_jobs + notification_deliveries: every alert is saved
--    first, then sent. Failed sends are retried with back-off by the app
--    and by the background worker; each device gets each alert once; every
--    attempt is logged. Only the server (service role) can touch these.
--
-- Run this whole file once in Supabase -> SQL Editor, BEFORE deploying the
-- app update that uses it. Safe to run on the current app, and to re-run.
-- Needs 0023 (is_manager) to have been run.

-- ── Staff devices ───────────────────────────────────────────────────────
alter table public.staff_push_subscriptions
  add column if not exists device_label text,
  add column if not exists user_agent text,
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists last_success_at timestamptz,
  add column if not exists failure_count int not null default 0;

create index if not exists staff_push_subscriptions_user_id_idx
  on public.staff_push_subscriptions(user_id);

drop policy if exists "admins manage staff push subscriptions" on public.staff_push_subscriptions;
drop policy if exists "staff read own devices" on public.staff_push_subscriptions;
drop policy if exists "staff remove own devices" on public.staff_push_subscriptions;

create policy "staff read own devices"
  on public.staff_push_subscriptions for select
  to authenticated
  using (user_id = auth.uid() or public.is_manager());

create policy "staff remove own devices"
  on public.staff_push_subscriptions for delete
  to authenticated
  using (user_id = auth.uid() or public.is_manager());

-- No insert/update policy: devices are registered only through this.
create or replace function public.register_staff_device(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_label text default null,
  p_user_agent text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'not_staff';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 20 and 200
     or coalesce(length(p_auth), 0) not between 8 and 100 then
    raise exception 'bad_subscription';
  end if;

  insert into staff_push_subscriptions (user_id, endpoint, p256dh, auth, device_label, user_agent, last_seen_at, failure_count)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_label, 80), left(p_user_agent, 300), now(), 0)
  on conflict (endpoint) do update
    set user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = coalesce(excluded.device_label, staff_push_subscriptions.device_label),
        user_agent = coalesce(excluded.user_agent, staff_push_subscriptions.user_agent),
        last_seen_at = now(),
        failure_count = 0
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.register_staff_device(text, text, text, text, text) from public, anon;
grant execute on function public.register_staff_device(text, text, text, text, text) to authenticated;

-- The push address itself is an unguessable secret only this device knows,
-- so knowing it is enough to stop staff alerts to it.
create or replace function public.forget_push_device(p_endpoint text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from staff_push_subscriptions where endpoint = p_endpoint;
$$;

revoke all on function public.forget_push_device(text) from public;
grant execute on function public.forget_push_device(text) to anon, authenticated;

-- Browser replaced this device's push address (service worker
-- 'pushsubscriptionchange'): move staff and guest rows to the new one.
create or replace function public.rotate_push_endpoint(
  p_old_endpoint text,
  p_new_endpoint text,
  p_p256dh text,
  p_auth text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_new_endpoint is null or p_new_endpoint !~ '^https://' or length(p_new_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 20 and 200
     or coalesce(length(p_auth), 0) not between 8 and 100 then
    raise exception 'bad_subscription';
  end if;
  if p_old_endpoint is null or p_old_endpoint = p_new_endpoint then
    return;
  end if;

  delete from staff_push_subscriptions where endpoint = p_new_endpoint
    and exists (select 1 from staff_push_subscriptions where endpoint = p_old_endpoint);
  update staff_push_subscriptions
     set endpoint = p_new_endpoint, p256dh = p_p256dh, auth = p_auth, last_seen_at = now(), failure_count = 0
   where endpoint = p_old_endpoint;

  update push_subscriptions p
     set endpoint = p_new_endpoint, p256dh = p_p256dh, auth = p_auth
   where p.endpoint = p_old_endpoint
     and not exists (select 1 from push_subscriptions q where q.order_id = p.order_id and q.endpoint = p_new_endpoint);
  delete from push_subscriptions where endpoint = p_old_endpoint;
end;
$$;

revoke all on function public.rotate_push_endpoint(text, text, text, text) from public;
grant execute on function public.rotate_push_endpoint(text, text, text, text) to anon, authenticated;

-- ── Preferences ─────────────────────────────────────────────────────────
create table if not exists public.staff_notification_prefs (
  user_id uuid primary key references public.admin_users(id) on delete cascade,
  new_orders boolean not null default true,
  service_requests boolean not null default true,
  order_ready boolean not null default true,
  announcements boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.staff_notification_prefs enable row level security;

drop policy if exists "staff read own prefs" on public.staff_notification_prefs;
drop policy if exists "staff add own prefs" on public.staff_notification_prefs;
drop policy if exists "staff change own prefs" on public.staff_notification_prefs;

create policy "staff read own prefs"
  on public.staff_notification_prefs for select
  to authenticated
  using (user_id = auth.uid());

create policy "staff add own prefs"
  on public.staff_notification_prefs for insert
  to authenticated
  with check (user_id = auth.uid() and public.is_admin());

create policy "staff change own prefs"
  on public.staff_notification_prefs for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ── Outbox and delivery log (server only: RLS on, no policies) ──────────
create table if not exists public.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  -- 'staff' = staff devices; 'guest' = devices following one order.
  audience text not null check (audience in ('staff', 'guest')),
  -- new_order | service_request | order_ready | announcement | order_status | test
  event text not null,
  -- Same key twice = same alert: the second is ignored.
  dedupe_key text not null unique,
  title text not null,
  body text not null,
  url text not null default '/',
  tag text not null,
  table_id uuid references public.tables(id) on delete set null,
  order_id uuid references public.orders(id) on delete cascade,
  target_user_id uuid references public.admin_users(id) on delete cascade,
  target_endpoint text,
  -- Alerts older than this are dropped instead of sent late.
  expires_at timestamptz not null default now() + interval '1 hour',
  status text not null default 'pending' check (status in ('pending', 'sending', 'done', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  delivered int not null default 0,
  failed int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists notification_jobs_due_idx
  on public.notification_jobs(next_attempt_at)
  where status in ('pending', 'sending');
create index if not exists notification_jobs_created_idx
  on public.notification_jobs(created_at desc);

create table if not exists public.notification_deliveries (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.notification_jobs(id) on delete cascade,
  subscription_id uuid,
  user_id uuid,
  push_service text,
  ok boolean not null,
  status_code int,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists notification_deliveries_job_idx on public.notification_deliveries(job_id);
-- One successful delivery per device per alert.
create unique index if not exists notification_deliveries_once_idx
  on public.notification_deliveries(job_id, subscription_id)
  where ok;

alter table public.notification_jobs enable row level security;
alter table public.notification_deliveries enable row level security;
revoke all on public.notification_jobs from anon, authenticated;
revoke all on public.notification_deliveries from anon, authenticated;

-- Hands out due alerts to one sender at a time. 'sending' rows whose
-- sender died are handed out again after two minutes.
create or replace function public.claim_notification_jobs(p_limit int default 20, p_job_id uuid default null)
returns setof public.notification_jobs
language sql
security definer
set search_path = public
as $$
  update notification_jobs j
     set status = 'sending', locked_at = now(), attempts = j.attempts + 1
   where j.id in (
     select id from notification_jobs
      where (p_job_id is null or id = p_job_id)
        and ((status = 'pending' and next_attempt_at <= now())
             or (status = 'sending' and locked_at < now() - interval '2 minutes'))
      order by next_attempt_at
      limit greatest(1, least(p_limit, 100))
      for update skip locked
   )
  returning j.*;
$$;

revoke all on function public.claim_notification_jobs(int, uuid) from public, anon, authenticated;
grant execute on function public.claim_notification_jobs(int, uuid) to service_role;

-- Keeps the log small: finished alerts older than 30 days go.
create or replace function public.prune_notification_jobs()
returns int
language sql
security definer
set search_path = public
as $$
  with gone as (
    delete from notification_jobs
     where status in ('done', 'failed') and created_at < now() - interval '30 days'
     returning 1
  )
  select count(*)::int from gone;
$$;

revoke all on function public.prune_notification_jobs() from public, anon, authenticated;
grant execute on function public.prune_notification_jobs() to service_role;
