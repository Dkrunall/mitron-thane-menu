'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { createGuestClient } from '@/lib/supabase/guest';
import { getCurrentAdmin } from '@/lib/data/admin';
import { requireManager } from '@/lib/actions/requireManager';
import { ActionError, toActionResult, type ActionResult } from '@/lib/actions/errors';
import { notifyAnnouncement, sendStaffTestPush, type TestPushResult } from '@/lib/push/notify';

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

function validSubscription(s: PushSubscriptionInput | null | undefined): s is PushSubscriptionInput {
  return (
    !!s &&
    typeof s.endpoint === 'string' &&
    s.endpoint.startsWith('https://') &&
    s.endpoint.length <= 1000 &&
    typeof s.keys?.p256dh === 'string' &&
    typeof s.keys?.auth === 'string'
  );
}

/**
 * Guest: get "your order is ready" on this device for this order. Silent on
 * failure: the order page still updates live and plays a sound either way.
 */
export async function subscribeToOrderPush(orderId: string, subscription: PushSubscriptionInput) {
  if (!validSubscription(subscription)) return;
  const supabase = createGuestClient({ order: orderId });
  // A plain insert: guests have no SELECT policy here, which an upsert needs.
  const { error } = await supabase.from('push_subscriptions').insert({
    order_id: orderId,
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  });
  // 23505 = this phone is already subscribed for this order (page reopened).
  if (error && error.code !== '23505') console.error('subscribeToOrderPush failed:', error);
}

/**
 * Staff: this device gets background alerts for whoever is signed in. If
 * someone else used this phone before, it moves to the current person
 * (register_staff_device, 0025). Returns false when it didn't save.
 */
export async function subscribeStaffPush(
  subscription: PushSubscriptionInput,
  device?: { label?: string; userAgent?: string }
): Promise<boolean> {
  try {
    if (!validSubscription(subscription)) return false;
    if (!(await getCurrentAdmin())) return false;
    const supabase = await createClient();
    const { error } = await supabase.rpc('register_staff_device', {
      p_endpoint: subscription.endpoint,
      p_p256dh: subscription.keys.p256dh,
      p_auth: subscription.keys.auth,
      p_label: device?.label?.slice(0, 80) ?? null,
      p_user_agent: device?.userAgent?.slice(0, 300) ?? null,
    });
    if (error) {
      console.error('subscribeStaffPush failed:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.error('subscribeStaffPush failed:', err);
    return false;
  }
}

/**
 * Stops staff alerts on this device. Used on sign-out and on the sign-in
 * page (after a sign-out or an expired session), so a shared phone never
 * keeps buzzing for the previous person. Works signed in or not: the push
 * address is a secret only this device has.
 */
export async function unsubscribeStaffPush(endpoint: string): Promise<void> {
  try {
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://')) return;
    const supabase = await createClient();
    const { error } = await supabase.rpc('forget_push_device', { p_endpoint: endpoint });
    if (error) console.error('unsubscribeStaffPush failed:', error);
  } catch (err) {
    console.error('unsubscribeStaffPush failed:', err);
  }
}

/** "Send test alert": one background push to this device, if it's this person's. */
export async function sendTestStaffAlert(endpoint: string): Promise<TestPushResult | 'failed'> {
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return 'failed';
    const supabase = await createClient();
    const { data } = await supabase
      .from('staff_push_subscriptions')
      .select('id')
      .eq('endpoint', endpoint)
      .eq('user_id', admin.id)
      .maybeSingle();
    if (!data) return 'not-registered';
    return sendStaffTestPush(endpoint, admin.id);
  } catch (err) {
    console.error('sendTestStaffAlert failed:', err);
    return 'failed';
  }
}

/** Remove a device from alerts: your own, or anyone's if you're a manager. */
export async function removeStaffDevice(id: string): Promise<ActionResult> {
  return toActionResult(
    async () => {
      if (!(await getCurrentAdmin())) throw new ActionError('Please sign in again.');
      const supabase = await createClient();
      const { data, error } = await supabase.from('staff_push_subscriptions').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new ActionError('That device is already gone.');
      revalidatePath('/admin/alerts');
    },
    'Could not remove that device.',
    'removeStaffDevice'
  );
}

export interface AlertPrefsInput {
  newOrders: boolean;
  serviceRequests: boolean;
  orderReady: boolean;
  announcements: boolean;
}

/** Which alerts the signed-in person wants on their devices. */
export async function saveAlertPrefs(prefs: AlertPrefsInput): Promise<ActionResult> {
  return toActionResult(
    async () => {
      const admin = await getCurrentAdmin();
      if (!admin) throw new ActionError('Please sign in again.');
      const supabase = await createClient();
      const { error } = await supabase.from('staff_notification_prefs').upsert(
        {
          user_id: admin.id,
          new_orders: !!prefs.newOrders,
          service_requests: !!prefs.serviceRequests,
          order_ready: !!prefs.orderReady,
          announcements: !!prefs.announcements,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (error) throw error;
    },
    'Could not save your alert settings.',
    'saveAlertPrefs'
  );
}

/** Manager: send a short message to every staff device. */
export async function sendStaffAnnouncement(title: string, body: string): Promise<ActionResult> {
  return toActionResult(
    async () => {
      await requireManager();
      const t = title.trim();
      const b = body.trim();
      if (t.length < 2 || t.length > 60) throw new ActionError('Title must be 2 to 60 characters.');
      if (b.length < 2 || b.length > 200) throw new ActionError('Message must be 2 to 200 characters.');
      notifyAnnouncement(crypto.randomUUID(), t, b);
      revalidatePath('/admin/alerts');
    },
    'Could not send the announcement.',
    'sendStaffAnnouncement'
  );
}
