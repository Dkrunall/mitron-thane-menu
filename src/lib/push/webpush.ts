// Server-only. The one place that talks to browser push services with the
// VAPID private key. Never import this from client code.
import webpush from 'web-push';

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY;
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@mitroncafe.in';

// Missing or invalid keys just switch push off: setVapidDetails throws on a
// bad key, and an unguarded throw here would break every action that
// imports this file (placing orders included).
function configure(): boolean {
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return false;
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    return true;
  } catch (err) {
    console.error('[push] disabled, invalid VAPID settings:', err instanceof Error ? err.message : err);
    return false;
  }
}

export const pushConfigured = configure();

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushResult {
  ok: boolean;
  statusCode: number | null;
  /** The browser dropped this subscription (404/410): delete it. */
  gone: boolean;
  /** Worth trying again later (rate limit, push service down, network). */
  transient: boolean;
  error: string | null;
}

/** Which push service a device uses (fcm.googleapis.com, web.push.apple.com...), for the log. */
export function pushServiceOf(endpoint: string): string | null {
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}

export async function sendPush(target: PushTarget, payload: string, ttlSeconds: number): Promise<PushResult> {
  try {
    const res = await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      payload,
      {
        TTL: Math.max(30, Math.min(Math.round(ttlSeconds), 24 * 60 * 60)),
        // Asks Android to wake the phone now instead of at the next doze window.
        urgency: 'high',
        timeout: 10_000,
      }
    );
    return { ok: true, statusCode: res.statusCode, gone: false, transient: false, error: null };
  } catch (err) {
    const statusCode = (err as { statusCode?: number } | null)?.statusCode ?? null;
    const message = err instanceof Error ? err.message : String(err);
    const gone = statusCode === 404 || statusCode === 410;
    const transient = statusCode === null || statusCode === 429 || statusCode >= 500;
    return { ok: false, statusCode, gone, transient, error: message.slice(0, 300) };
  }
}
