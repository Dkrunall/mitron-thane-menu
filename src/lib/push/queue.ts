// Server-only. Every alert is saved to notification_jobs first, then sent.
// Sending happens after the response (`after`), so a guest placing an order
// or staff tapping a button never waits on push services, and a push
// failure can never undo or block what they did. Failed sends are retried
// with back-off: by later requests, by the background worker
// (scripts/push-worker.mjs) or by a cron hitting /api/push/drain.
import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdminRole, Database, NotificationEvent, NotificationJobRow } from '@/types/database';
import { createServiceClient } from '@/lib/supabase/service';
import { pushConfigured, pushServiceOf, sendPush, type PushResult } from '@/lib/push/webpush';

type Service = SupabaseClient<Database>;

export interface NewNotification {
  audience: 'staff' | 'guest';
  event: NotificationEvent;
  /** Same key twice = same alert; the second is ignored. */
  dedupeKey: string;
  title: string;
  body: string;
  url: string;
  tag: string;
  tableId?: string | null;
  orderId?: string | null;
  targetUserId?: string | null;
  targetEndpoint?: string | null;
  /** Drop the alert instead of delivering it later than this. */
  ttlMinutes: number;
  /** Hold it back this long before sending (test alerts). */
  delayMs?: number;
}

const MAX_ATTEMPTS = 5;
const RETRY_DELAYS_S = [15, 60, 180, 600];
/** A staff device that failed this many times in a row is dropped. */
const MAX_DEVICE_FAILURES = 15;

/** Saves an alert and sends it right after the current response. Never throws. */
export function enqueueNotification(n: NewNotification) {
  if (!pushConfigured) return;
  try {
    after(async () => {
      const supabase = createServiceClient();
      if (!supabase) return;
      try {
        const now = Date.now();
        const { data, error } = await supabase
          .from('notification_jobs')
          .insert({
            audience: n.audience,
            event: n.event,
            dedupe_key: n.dedupeKey,
            title: n.title.slice(0, 120),
            body: n.body.slice(0, 300),
            url: n.url,
            tag: n.tag,
            table_id: n.tableId ?? null,
            order_id: n.orderId ?? null,
            target_user_id: n.targetUserId ?? null,
            target_endpoint: n.targetEndpoint ?? null,
            expires_at: new Date(now + n.ttlMinutes * 60_000).toISOString(),
            next_attempt_at: new Date(now + (n.delayMs ?? 0)).toISOString(),
          })
          .select('id')
          .single();
        if (error) {
          // 23505: this exact alert was already queued (double tap, retry).
          if (error.code !== '23505') console.error('[push] could not queue alert:', error.message);
          return;
        }
        if (n.delayMs) await new Promise((resolve) => setTimeout(resolve, n.delayMs));
        await processDueJobs(supabase, { jobId: data.id });
        // Pick up any earlier alert still waiting for a retry.
        await processDueJobs(supabase, { limit: 10 });
      } catch (err) {
        console.error('[push] send after response failed:', err);
      }
    });
  } catch (err) {
    // `after` outside a request (should not happen): never break the caller.
    console.error('[push] could not schedule alert:', err);
  }
}

/** Claims due alerts and sends them. Used after requests and by /api/push/drain. */
export async function processDueJobs(
  supabase: Service,
  { limit = 20, jobId = null }: { limit?: number; jobId?: string | null } = {}
): Promise<{ jobs: number; delivered: number; failed: number }> {
  const { data: jobs, error } = await supabase.rpc('claim_notification_jobs', { p_limit: limit, p_job_id: jobId });
  if (error) {
    console.error('[push] claim failed:', error.message);
    return { jobs: 0, delivered: 0, failed: 0 };
  }
  let delivered = 0;
  let failed = 0;
  for (const job of jobs ?? []) {
    try {
      const r = await processJob(supabase, job);
      delivered += r.delivered;
      failed += r.failed;
    } catch (err) {
      console.error('[push] job failed', job.id, err);
      await supabase
        .from('notification_jobs')
        .update({ status: 'pending', next_attempt_at: retryAt(job.attempts), last_error: String(err).slice(0, 300) })
        .eq('id', job.id);
    }
  }
  return { jobs: (jobs ?? []).length, delivered, failed };
}

function retryAt(attempts: number): string {
  const seconds = RETRY_DELAYS_S[Math.min(Math.max(attempts - 1, 0), RETRY_DELAYS_S.length - 1)];
  return new Date(Date.now() + seconds * 1000).toISOString();
}

interface Recipient {
  id: string;
  userId: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  failureCount: number;
}

type PrefKey = 'new_orders' | 'service_requests' | 'order_ready' | 'announcements';
const PREF_FOR_EVENT: Partial<Record<NotificationEvent, PrefKey>> = {
  new_order: 'new_orders',
  order_corrected: 'new_orders',
  service_request: 'service_requests',
  order_ready: 'order_ready',
  announcement: 'announcements',
};

/**
 * Who on staff gets a table alert:
 *  - new order / corrected order / call waiter / bill: managers and kitchen for every table;
 *    a captain only for the tables they picked today (same rule as what
 *    they can see, 0019_captains.sql);
 *  - order ready: the table's captain and managers (kitchen sent it);
 *  - announcements and tests: everyone they're addressed to.
 * Each person's own on/off choices (staff_notification_prefs) apply too.
 */
function staffWants(role: AdminRole, userId: string, event: NotificationEvent, tableCaptain: string | null): boolean {
  if (event === 'announcement' || event === 'test') return true;
  if (role === 'manager') return true;
  if (role === 'kitchen') return event !== 'order_ready';
  return tableCaptain === userId;
}

async function staffRecipients(supabase: Service, job: NotificationJobRow): Promise<Recipient[]> {
  const [subsResult, staffResult, picksResult, prefsResult] = await Promise.all([
    supabase.from('staff_push_subscriptions').select('id, user_id, endpoint, p256dh, auth, failure_count'),
    supabase.from('admin_users').select('id, role'),
    job.table_id ? supabase.rpc('todays_captain_tables') : Promise.resolve({ data: [], error: null }),
    supabase.from('staff_notification_prefs').select('*'),
  ]);
  if (subsResult.error) throw subsResult.error;
  if (staffResult.error) throw staffResult.error;
  // Without today's picks, managers and kitchen still get it.
  if (picksResult.error) console.error('[push] could not read table picks:', picksResult.error.message);
  if (prefsResult.error) console.error('[push] could not read alert settings:', prefsResult.error.message);

  const roleById = new Map((staffResult.data ?? []).map((a) => [a.id, a.role]));
  const prefsById = new Map((prefsResult.data ?? []).map((p) => [p.user_id, p]));
  const tableCaptain = (picksResult.data ?? []).find((p) => p.table_id === job.table_id)?.captain_id ?? null;
  const prefKey = PREF_FOR_EVENT[job.event];

  return (subsResult.data ?? [])
    .filter((sub) => {
      if (job.target_endpoint && sub.endpoint !== job.target_endpoint) return false;
      if (job.target_user_id && sub.user_id !== job.target_user_id) return false;
      const role = roleById.get(sub.user_id);
      // Removed staff: their phones get nothing.
      if (!role) return false;
      if (prefKey && prefsById.get(sub.user_id)?.[prefKey] === false) return false;
      return staffWants(role, sub.user_id, job.event, tableCaptain);
    })
    .map((sub) => ({
      id: sub.id,
      userId: sub.user_id,
      endpoint: sub.endpoint,
      p256dh: sub.p256dh,
      auth: sub.auth,
      failureCount: sub.failure_count,
    }));
}

async function guestRecipients(supabase: Service, job: NotificationJobRow): Promise<Recipient[]> {
  if (!job.order_id) return [];
  const { data, error } = await supabase
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth')
    .eq('order_id', job.order_id);
  if (error) throw error;
  return (data ?? []).map((s) => ({ id: s.id, userId: null, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, failureCount: 0 }));
}

async function processJob(supabase: Service, job: NotificationJobRow): Promise<{ delivered: number; failed: number }> {
  const expiresAt = Date.parse(job.expires_at);
  if (expiresAt <= Date.now()) {
    await finish(supabase, job, 'failed', 0, 0, 'expired before it could be delivered');
    return { delivered: 0, failed: 0 };
  }

  const recipients = job.audience === 'staff' ? await staffRecipients(supabase, job) : await guestRecipients(supabase, job);

  // A device that already got this alert (earlier attempt) is skipped.
  const { data: done } = await supabase
    .from('notification_deliveries')
    .select('subscription_id')
    .eq('job_id', job.id)
    .eq('ok', true);
  const alreadySent = new Set((done ?? []).map((d) => d.subscription_id));
  const pending = recipients.filter((r) => !alreadySent.has(r.id));

  // Lock-screen text: no prices, no guest details (see notify.ts).
  const payload = JSON.stringify({
    title: job.title,
    body: job.body,
    url: job.url,
    tag: job.tag,
    renotify: true,
    requireInteraction: job.audience === 'staff' && job.event !== 'test',
  });
  const ttlSeconds = (expiresAt - Date.now()) / 1000;

  const results: { r: Recipient; res: PushResult }[] = await Promise.all(
    pending.map(async (r) => ({ r, res: await sendPush(r, payload, ttlSeconds) }))
  );

  if (results.length > 0) {
    const { error: logError } = await supabase.from('notification_deliveries').insert(
      results.map(({ r, res }) => ({
        job_id: job.id,
        subscription_id: r.id,
        user_id: r.userId,
        push_service: pushServiceOf(r.endpoint),
        ok: res.ok,
        status_code: res.statusCode,
        error: res.error,
      }))
    );
    if (logError) console.error('[push] could not log deliveries:', logError.message);
  }

  const table = job.audience === 'staff' ? 'staff_push_subscriptions' : 'push_subscriptions';
  const goneIds = results.filter(({ res }) => res.gone).map(({ r }) => r.id);
  if (goneIds.length > 0) await supabase.from(table).delete().in('id', goneIds);

  if (job.audience === 'staff') {
    const okIds = results.filter(({ res }) => res.ok).map(({ r }) => r.id);
    if (okIds.length > 0) {
      await supabase
        .from('staff_push_subscriptions')
        .update({ last_success_at: new Date().toISOString(), failure_count: 0 })
        .in('id', okIds);
    }
    for (const { r } of results.filter(({ res }) => !res.ok && !res.gone)) {
      const failures = r.failureCount + 1;
      if (failures >= MAX_DEVICE_FAILURES) {
        await supabase.from('staff_push_subscriptions').delete().eq('id', r.id);
      } else {
        await supabase.from('staff_push_subscriptions').update({ failure_count: failures }).eq('id', r.id);
      }
    }
  }

  const delivered = results.filter(({ res }) => res.ok).length;
  const failed = results.filter(({ res }) => !res.ok).length;
  const transient = results.filter(({ res }) => res.transient);
  const lastError = results.find(({ res }) => !res.ok)?.res.error ?? null;

  if (transient.length > 0 && job.attempts < MAX_ATTEMPTS) {
    await supabase
      .from('notification_jobs')
      .update({
        status: 'pending',
        next_attempt_at: retryAt(job.attempts),
        locked_at: null,
        delivered: job.delivered + delivered,
        failed: job.failed + failed,
        last_error: lastError,
      })
      .eq('id', job.id);
  } else {
    const everDelivered = job.delivered + delivered;
    const status = failed > 0 && everDelivered === 0 ? 'failed' : 'done';
    await finish(supabase, job, status, delivered, failed, lastError ?? (recipients.length === 0 ? 'no devices to send to' : null));
  }
  return { delivered, failed };
}

async function finish(
  supabase: Service,
  job: NotificationJobRow,
  status: 'done' | 'failed',
  delivered: number,
  failed: number,
  lastError: string | null
) {
  await supabase
    .from('notification_jobs')
    .update({
      status,
      locked_at: null,
      finished_at: new Date().toISOString(),
      delivered: job.delivered + delivered,
      failed: job.failed + failed,
      last_error: lastError,
    })
    .eq('id', job.id);
}
