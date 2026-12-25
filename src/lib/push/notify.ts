// Server-only. What each restaurant event sends, and to whom. Everything
// goes through the queue (lib/push/queue.ts): saved, sent after the
// response, retried, logged. Nothing here throws into the caller, so a push
// problem can never block placing an order or changing a status.
//
// Lock-screen text stays short and private: table number, item count,
// status. No prices, dish lists or guest details.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, OrderStatus } from '@/types/database';
import { enqueueNotification } from '@/lib/push/queue';
import { pushConfigured } from '@/lib/push/webpush';
import { createServiceClient } from '@/lib/supabase/service';

const STAFF_URL = '/admin/dashboard';

const shortId = (id: string) => id.replace(/-/g, '').slice(0, 4).toUpperCase();

/** A guest placed an order: staff who look after that table. */
export function notifyNewOrder(order: { id: string; tableId: string; tableNumber: string; itemCount: number }) {
  enqueueNotification({
    audience: 'staff',
    event: 'new_order',
    dedupeKey: `new_order:${order.id}`,
    title: `New order — Table ${order.tableNumber}`,
    body: `${order.itemCount} ${order.itemCount === 1 ? 'item' : 'items'} · tap to open Live Orders`,
    // Same tag as the in-page alert on Live Orders, so the two collapse.
    tag: `new-order-${order.id}`,
    url: STAFF_URL,
    tableId: order.tableId,
    orderId: order.id,
    ttlMinutes: 120,
  });
}

/** Call waiter / request bill. */
export function notifyServiceRequest(request: { id: string; tableId: string; tableNumber: string; label: string }) {
  enqueueNotification({
    audience: 'staff',
    event: 'service_request',
    dedupeKey: `service_request:${request.id}`,
    title: `Table ${request.tableNumber} — ${request.label}`,
    body: 'Tap to view on Live Orders.',
    tag: `service-request-${request.id}`,
    url: STAFF_URL,
    tableId: request.tableId,
    ttlMinutes: 30,
  });
}

// What the guest's phone shows for each order status change. 'placed'
// (they just did that) sends nothing.
const GUEST_STATUS: Partial<Record<OrderStatus, (table: string) => { title: string; body: string }>> = {
  preparing: (table) => ({ title: 'Your order is being prepared 🍳', body: `Table ${table} — the kitchen has started on your order.` }),
  ready: (table) => ({ title: 'Your order is ready! 🔔', body: `Table ${table} — staff is bringing it to you.` }),
  served: (table) => ({ title: 'Your order has been served 🍽️', body: `Table ${table} — enjoy your meal! Tap to rate your order.` }),
};

function notifyOrderStatus(order: { id: string; tableId: string; tableNumber: string }, status: OrderStatus) {
  const message = GUEST_STATUS[status];
  if (message) {
    enqueueNotification({
      audience: 'guest',
      event: 'order_status',
      dedupeKey: `order_status:${order.id}:${status}`,
      ...message(order.tableNumber),
      // One tag per order: "Ready" replaces "Preparing" in the tray.
      tag: `order-status-${order.id}`,
      url: `/order/status?table=${order.tableNumber}&order=${order.id}`,
      orderId: order.id,
      ttlMinutes: 60,
    });
  }
  if (status === 'ready') {
    enqueueNotification({
      audience: 'staff',
      event: 'order_ready',
      dedupeKey: `order_ready:${order.id}`,
      title: `Ready to serve — Table ${order.tableNumber}`,
      body: `Order #${shortId(order.id)} is ready at the pass.`,
      tag: `order-ready-${order.id}`,
      url: STAFF_URL,
      tableId: order.tableId,
      orderId: order.id,
      ttlMinutes: 30,
    });
  }
}

/**
 * Wraps an order_items change that might move the order's status (the
 * order's status is worked out by a DB trigger, 0011_order_item_status.sql)
 * and sends the status alerts once if it actually moved.
 */
export async function runAndNotifyOnStatusChange<T>(
  supabase: SupabaseClient<Database>,
  orderId: string,
  fn: () => Promise<T>
): Promise<T> {
  const { data: before } = await supabase
    .from('orders')
    .select('status, table_id, tables ( table_number )')
    .eq('id', orderId)
    .maybeSingle();

  const result = await fn();

  if (before) {
    try {
      const { data: after } = await supabase.from('orders').select('status').eq('id', orderId).maybeSingle();
      if (after && after.status !== before.status) {
        notifyOrderStatus({ id: orderId, tableId: before.table_id, tableNumber: before.tables.table_number }, after.status);
      }
    } catch (err) {
      // The status change already happened; alerts are extra.
      console.error('[push] status alert failed:', err);
    }
  }
  return result;
}

/**
 * Staff cancelled an order or changed what's on it: the kitchen, managers
 * and the table's captain need to know, and so does the guest. Never throws:
 * the change is already saved.
 */
export async function notifyOrderCorrected(supabase: SupabaseClient<Database>, orderId: string, cancelled: boolean) {
  try {
    const { data: order } = await supabase
      .from('orders')
      .select('table_id, tables ( table_number )')
      .eq('id', orderId)
      .maybeSingle();
    if (!order) return;
    const table = order.tables.table_number;
    const id = crypto.randomUUID();
    enqueueNotification({
      audience: 'staff',
      event: 'order_corrected',
      dedupeKey: `order_corrected:staff:${id}`,
      title: cancelled ? `Order cancelled — Table ${table}` : `Order changed — Table ${table}`,
      body: `Order #${shortId(orderId)} · tap to open Live Orders`,
      tag: `order-corrected-${orderId}`,
      url: STAFF_URL,
      tableId: order.table_id,
      orderId,
      ttlMinutes: 60,
    });
    enqueueNotification({
      audience: 'guest',
      event: 'order_corrected',
      dedupeKey: `order_corrected:guest:${id}`,
      title: cancelled ? 'Your order was cancelled' : 'Your order was changed',
      body: `Table ${table} — tap to see it, or ask our staff.`,
      tag: `order-corrected-${orderId}`,
      url: `/order/status?table=${table}&order=${orderId}`,
      orderId,
      ttlMinutes: 60,
    });
  } catch (err) {
    console.error('[push] correction alert failed:', err);
  }
}

/** Manager announcement to every staff device (each person can mute these). */
export function notifyAnnouncement(id: string, title: string, body: string) {
  enqueueNotification({
    audience: 'staff',
    event: 'announcement',
    dedupeKey: `announcement:${id}`,
    title: `📣 ${title}`,
    body,
    tag: `announcement-${id}`,
    url: '/admin/alerts',
    ttlMinutes: 12 * 60,
  });
}

export type TestPushResult = 'scheduled' | 'not-registered' | 'disabled';

/**
 * "Send test alert": one alert to just this device, 5 seconds later, so the
 * phone can be locked first to see a real background alert.
 */
export function sendStaffTestPush(endpoint: string, userId: string): TestPushResult {
  if (!pushConfigured || !createServiceClient()) return 'disabled';
  enqueueNotification({
    audience: 'staff',
    event: 'test',
    dedupeKey: `test:${crypto.randomUUID()}`,
    title: 'Test alert — Mitron Staff',
    body: 'Background alerts are working on this phone.',
    tag: `staff-test-${Date.now()}`,
    url: '/admin/alerts',
    targetEndpoint: endpoint,
    targetUserId: userId,
    ttlMinutes: 10,
    delayMs: 5000,
  });
  return 'scheduled';
}
