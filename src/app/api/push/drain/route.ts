import { timingSafeEqual } from 'node:crypto';
import { createServiceClient } from '@/lib/supabase/service';
import { processDueJobs } from '@/lib/push/queue';
import { pushConfigured } from '@/lib/push/webpush';

// Sends alerts that are due: retries, and anything the app didn't get to
// send right away. Called every few seconds by the background worker
// (scripts/push-worker.mjs under PM2) or by a cron. Needs
// "Authorization: Bearer <PUSH_WORKER_SECRET>".

function authorized(request: Request): boolean {
  const secret = process.env.PUSH_WORKER_SECRET;
  if (!secret || secret.length < 24) return false;
  const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function drain(request: Request) {
  if (!authorized(request)) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const supabase = pushConfigured ? createServiceClient() : null;
  if (!supabase) return Response.json({ error: 'push not configured' }, { status: 503 });

  const result = await processDueJobs(supabase, { limit: 50 });
  // Now and then, drop finished alerts older than 30 days.
  let pruned = 0;
  if (Math.random() < 0.02) {
    const { data } = await supabase.rpc('prune_notification_jobs');
    pruned = data ?? 0;
  }
  return Response.json({ ok: true, ...result, pruned });
}

export const POST = drain;
export const GET = drain;
