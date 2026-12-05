# Staff and guest push alerts

How alerts reach phones with the Mitron site closed, and how to run it.

## How it works

1. Something happens: a guest orders, calls a waiter, asks for the bill;
   the kitchen marks food ready; a manager sends an announcement; an
   order's status changes.
2. The app saves the alert in `notification_jobs` (one row per alert; the
   same alert twice is ignored) and sends it right after replying to the
   person who caused it. Nobody waits for it, and a push failure can never
   undo or block the order or the status change.
3. Each device gets each alert once. Every send is logged in
   `notification_deliveries`. Devices the browser has dropped (404/410)
   are deleted; a staff device that fails 15 times in a row is dropped.
4. Sends that fail for a temporary reason (push service busy or down,
   network) are retried after 15 s, 1 min, 3 min and 10 min, by later
   requests and by the background worker. Alerts past their useful life
   (e.g. a new-order alert after 2 hours) are dropped, not sent late.

Who gets what (staff):

| Alert | Managers | Kitchen | Captains |
|---|---|---|---|
| New order | all tables | all tables | tables they picked today |
| Call waiter / bill | all tables | all tables | tables they picked today |
| Food ready to serve | all tables | no | tables they picked today |
| Announcement | yes | yes | yes |

Each person can switch any of these off for themselves on the Alerts page.
Guests get "being prepared / ready / served" for orders they asked to be
notified about.

Lock-screen text never has prices, dish lists or guest details: just the
table number, item count and status.

## Devices and sign-out

- Turning alerts on (Alerts page, or Live Orders) registers the device for
  the signed-in person. One person can have several devices.
- A shared phone belongs to whoever turned alerts on last. Signing out, or
  opening the sign-in page after a session ran out, removes it, so the
  previous person never gets alerts there.
- If the browser changes a device's push address, the service worker
  (`public/sw.js`, `pushsubscriptionchange`) moves it to the new one.
- Managers see every staff device on the Alerts page and can remove any;
  everyone else sees and removes only their own.

## Phones

- **Android:** Chrome (or Samsung Internet), no install needed. Allow
  notifications. On Xiaomi, Oppo, Vivo, Realme and Samsung, set Chrome's
  battery use to "Unrestricted"/"No restrictions", or alerts can be late.
- **iPhone (iOS 16.4+):** only from the Home Screen app. In Safari open the
  admin, Share → Add to Home Screen, open **Mitron Staff** from the Home
  Screen, sign in, Alerts → Turn on alerts. Guests on iPhone only get
  background alerts if they added the guest app to the Home Screen.
- **Desktop:** Chrome, Edge, Firefox, Safari (macOS 13+).

## Setup checklist

1. Supabase → SQL Editor: run `supabase/migrations/0025_push_notifications.sql`
   (after 0023 and 0024).
2. Hosting environment variables (server only, never `NEXT_PUBLIC_` except
   the public key):

   | Variable | Value |
   |---|---|
   | `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | already set |
   | `VAPID_PRIVATE_KEY` | already set |
   | `SUPABASE_SERVICE_ROLE_KEY` | already set |
   | `VAPID_SUBJECT` | `mailto:` address push services can contact |
   | `PUSH_WORKER_SECRET` | long random value, `openssl rand -hex 32` |

   `NEXT_PUBLIC_*` values are built into the app, so rebuild after changing them.
3. Deploy, then on each staff phone: sign in → Alerts → Turn on alerts →
   Send test alert → lock the phone; it should pop up within ~5 s.

## Background worker (retries)

Without it, retries still happen whenever the app is busy (each new alert
also sends any that are due). The worker makes retries happen within ~15 s
even when it's quiet. Use **one** of these.

**A. VPS with PM2**

```bash
sudo mkdir -p /etc/mitron
sudo tee /etc/mitron/push-worker.env >/dev/null <<'ENV'
PUSH_DRAIN_URL=https://thane.mitroncafe.in/api/push/drain
PUSH_WORKER_SECRET=<same value as the app>
ENV
sudo chmod 600 /etc/mitron/push-worker.env
cd /path/to/app && pm2 start ecosystem.config.cjs && pm2 save
pm2 startup   # once, so it starts again after a reboot
pm2 logs mitron-push-worker
```

**B. No PM2 (managed hosting): Supabase cron, every minute**

Supabase → Database → Extensions: enable `pg_cron` and `pg_net`, then in
the SQL Editor (replace the secret):

```sql
select cron.schedule(
  'mitron-push-drain',
  '* * * * *',
  $$ select net.http_post(
       url := 'https://thane.mitroncafe.in/api/push/drain',
       headers := jsonb_build_object('Authorization', 'Bearer <PUSH_WORKER_SECRET>')
     ) $$
);
-- to stop it: select cron.unschedule('mitron-push-drain');
```

Check it by hand: `curl -X POST -H "Authorization: Bearer <secret>" https://thane.mitroncafe.in/api/push/drain`
should answer `{"ok":true,...}`; without the secret it answers 401.

## Where to look when an alert doesn't arrive

Alerts page (managers) → Recent alerts: sent / retrying / failed, how many
devices got it, the last error. Then Staff devices: when each phone last
opened the app and last received an alert. "No devices to send to" means
nobody with that alert switched on has a registered phone for that table.
