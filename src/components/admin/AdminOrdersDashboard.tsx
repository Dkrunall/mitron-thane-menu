'use client';

import { throwIfActionError } from '@/lib/actions/errors';
import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from 'react';
import { createClient } from '@/lib/supabase/client';
import { fetchActiveOrders, groupOrdersByTable, type AdminOrder, type AdminOrderItem } from '@/lib/data/adminOrders';
import { fetchPendingServiceRequests, type ServiceRequestView } from '@/lib/data/serviceRequests';
import { advanceOrderItems, updateOrderItemStatus } from '@/lib/actions/adminOrders';
import { acknowledgeServiceRequest } from '@/lib/actions/serviceRequests';
import { sendTestStaffAlert } from '@/lib/actions/push';
import { isPushSupported } from '@/lib/push/subscribeClient';
import { isIOS, isStandalone, registerBackgroundAlerts, type BackgroundState } from '@/lib/push/staffDevice';
import { NEXT_STATUS, ORDER_STATUS_LABEL } from '@/lib/orderStatus';
import { formatPrice } from '@/lib/format';
import { useRefetchOnFocus } from '@/lib/useRefetchOnFocus';
import {
  getNotificationPermission,
  isNotificationSupported,
  playNewOrderChime,
  playServiceRequestChime,
  playStaleOrderChime,
  primeAudio,
  requestNotificationPermission,
  showBrowserNotification,
  vibrateIfSupported,
} from '@/lib/alerts';
import { BellIcon, BellOffIcon, CheckIcon, ConciergeBellIcon, DocumentIcon, WarningIcon } from '@/components/icons';
import type { AdminRole, OrderChangeRow, ServiceRequestType } from '@/types/database';
import { CorrectOrderPanel } from './CorrectOrderPanel';
import { fetchTodaysAssignments, type TableAssignment } from '@/lib/data/captainTables';
import Link from 'next/link';

const STALE_THRESHOLD_MS = 8 * 60 * 1000;
const STALE_REALERT_MS = 60 * 1000;
const STALE_CHECK_INTERVAL_MS = 15 * 1000;

function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m ago`;
}

const STATUS_STYLE: Record<string, string> = {
  placed: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  preparing: 'border-[#ff6830]/50 bg-[#ff6830]/15 text-[#ff8a3d]',
  ready: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  served: 'border-white/10 bg-zinc-900 text-zinc-400',
};

/** Per-item advance control — lets staff move one dish/drink forward
 *  independently of the rest of the order (a poured drink is done in
 *  seconds, a plated dish can take 20 minutes). The order's own status
 *  pill above is a read-only aggregate, kept in sync by a DB trigger. */
function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function ItemStatusButton({
  item,
  onChanged,
  onError,
}: {
  item: AdminOrderItem;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [localStatus, setLocalStatus] = useOptimistic(item.status);
  const nextStatus = NEXT_STATUS[localStatus];

  function handleAdvance() {
    if (!nextStatus) return;
    startTransition(async () => {
      setLocalStatus(nextStatus);
      try {
        const { error } = await updateOrderItemStatus(item.id, nextStatus);
        // localStatus reverts automatically on failure
        if (error) onError(error);
      } catch (err) {
        onError(errorMessage(err, 'Could not update item status. Check your connection.'));
      }
      // Reload inside the transition so the optimistic status is replaced by
      // the saved one, instead of flipping back while Realtime catches up.
      await onChanged();
    });
  }

  return (
    <button
      type="button"
      onClick={handleAdvance}
      disabled={isPending || !nextStatus}
      title={nextStatus ? `Mark ${ORDER_STATUS_LABEL[nextStatus]}` : 'Served'}
      className={`shrink-0 rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition-all ${STATUS_STYLE[localStatus] ?? ''
        } ${nextStatus ? 'hover:scale-[1.03] active:scale-95 cursor-pointer' : 'cursor-default opacity-80'} disabled:cursor-wait`}
    >
      {isPending ? '…' : ORDER_STATUS_LABEL[localStatus]}
    </button>
  );
}

function OrderCard({
  order,
  soundOn,
  canChangeServed,
  onChanged,
  onError,
}: {
  order: AdminOrder;
  canChangeServed: boolean;
  soundOn: boolean;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [localStatus, setLocalStatus] = useOptimistic(order.status);
  const nextStatus = NEXT_STATUS[localStatus];
  const [correcting, setCorrecting] = useState(false);
  const total = order.items.filter((i) => !i.cancelled).reduce((n, i) => n + i.priceAtOrder * i.quantity, 0);

  const [now, setNow] = useState(() => Date.now());
  const lastStaleAlertRef = useRef(0);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), STALE_CHECK_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  const waitingMs = now - new Date(order.createdAt).getTime();
  const isStale = localStatus === 'placed' && waitingMs > STALE_THRESHOLD_MS;

  useEffect(() => {
    if (!isStale) return;
    if (now - lastStaleAlertRef.current < STALE_REALERT_MS) return;
    lastStaleAlertRef.current = now;
    if (soundOn) playStaleOrderChime();
  }, [isStale, now, soundOn]);

  function handleAdvance() {
    if (!nextStatus) return;
    startTransition(async () => {
      setLocalStatus(nextStatus);
      try {
        // Bulk convenience for "everything's at the same stage, bump it
        // all forward" — internally per-item (see advanceOrderItems), so
        // it can't drift out of sync with the individual item controls
        // below.
        const { error } = await advanceOrderItems(order.id);
        // localStatus reverts automatically on failure
        if (error) onError(error);
      } catch (err) {
        onError(errorMessage(err, 'Could not update the order. Check your connection.'));
      }
      await onChanged();
    });
  }

  return (
    <div
      className={`overflow-hidden rounded-2xl border p-4 transition-all shadow-lg ${isStale
          ? 'border-rose-500/80 bg-rose-950/30 ring-2 ring-rose-500/40 animate-pulse'
          : 'border-white/10 bg-[#121215] hover:border-white/20'
        }`}
    >
      <div className="mb-3 flex items-center justify-between">
        <span className={`rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${STATUS_STYLE[localStatus] ?? ''}`}>
          {ORDER_STATUS_LABEL[localStatus]}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold text-zinc-500">#{order.id.slice(0, 6)}</span>
          <span className={`flex items-center gap-1 text-xs font-semibold ${isStale ? 'text-rose-400' : 'text-zinc-400'}`}>
            {isStale ? <WarningIcon className="h-3.5 w-3.5" /> : null}
            {timeAgo(order.createdAt)}
          </span>
        </div>
      </div>

      <ul className="mb-4 space-y-2 border-y border-white/5 py-2.5">
        {order.items.map((item) => (
          <li key={item.id} className={`text-xs ${item.cancelled ? 'opacity-50' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className={`font-bold text-zinc-100 ${item.cancelled ? 'line-through' : ''}`}>
                  <span className="text-[#ff8a3d] font-extrabold">{item.quantity}×</span> {item.menuItemName}
                </span>
                {item.variantLabel ? (
                  <span className="ml-1.5 rounded-md bg-zinc-800/80 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                    {item.variantLabel}
                  </span>
                ) : null}
                {item.addons ? (
                  <span className="ml-1.5 rounded-md bg-[#ff6830]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#ff8a3d]">
                    + {item.addons}
                  </span>
                ) : null}
                {item.notes ? (
                  <p className="mt-1 text-[11px] italic text-[#f37540]/90 font-medium">
                    &ldquo;{item.notes}&rdquo;
                  </p>
                ) : null}
              </div>
              {item.cancelled ? (
                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-rose-300">Cancelled</span>
              ) : (
                <ItemStatusButton item={item} onChanged={onChanged} onError={onError} />
              )}
            </div>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between">
        <span className="text-xs font-bold text-zinc-100">
          Total: <strong className="text-[#f97316] font-extrabold">{formatPrice(total)}</strong>
        </span>
        {nextStatus ? (
          <button
            type="button"
            onClick={handleAdvance}
            disabled={isPending}
            className="gold-gradient-btn rounded-xl px-3.5 py-1.5 text-xs font-bold shadow-md hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer"
          >
            {isPending ? 'Updating...' : `Mark ${ORDER_STATUS_LABEL[nextStatus]}`}
          </button>
        ) : null}
      </div>

      {correcting ? (
        <CorrectOrderPanel
          orderId={order.id}
          lines={order.items}
          canChangeServed={canChangeServed}
          onDone={onChanged}
          onClose={() => setCorrecting(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setCorrecting(true)}
          className="mt-2 py-1.5 text-[11px] font-semibold text-zinc-400 underline decoration-zinc-600 underline-offset-2 hover:text-zinc-200 cursor-pointer"
        >
          Cancel or correct
        </button>
      )}
    </div>
  );
}

const SERVICE_REQUEST_LABEL: Record<ServiceRequestType, { label: string; icon: typeof ConciergeBellIcon }> = {
  call_waiter: { label: 'Call Waiter', icon: ConciergeBellIcon },
  request_bill: { label: 'Request Bill', icon: DocumentIcon },
};

function ServiceRequestCard({ request, onAcknowledge }: { request: ServiceRequestView; onAcknowledge: (id: string) => void }) {
  const [isPending, startTransition] = useTransition();
  const { label, icon: Icon } = SERVICE_REQUEST_LABEL[request.type];

  function handleAcknowledge() {
    startTransition(async () => {
      try {
        throwIfActionError(await acknowledgeServiceRequest(request.id));
        onAcknowledge(request.id);
      } catch {
        // leave it in the list — the admin can just try again
      }
    });
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#121215] px-4 py-3 shadow-md hover:border-white/20 transition-colors">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#ff6830]/15 text-[#ff8a3d] border border-[#ff6830]/30 shadow-[0_0_12px_rgba(230,64,26,0.15)]">
          <Icon className="h-4.5 w-4.5" />
        </span>
        <div>
          <p className="text-sm font-bold text-zinc-100">
            Table {request.tableNumber} · {label}
          </p>
          <p className="text-xs text-zinc-400">{timeAgo(request.createdAt)}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={handleAcknowledge}
        disabled={isPending}
        className="gold-gradient-btn flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold shadow-md hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer"
      >
        <CheckIcon className="h-3.5 w-3.5" />
        {isPending ? 'Clearing...' : 'Done'}
      </button>
    </div>
  );
}

type NotificationState = NotificationPermission | 'unsupported' | null;
function AlertsControl({ soundOn, onToggleSound }: { soundOn: boolean; onToggleSound: (on: boolean) => void }) {
  const [permission, setPermission] = useState<NotificationState>(null);
  const [background, setBackground] = useState<BackgroundState>('checking');

  useEffect(() => {
    let cancelled = false;
    const current = isNotificationSupported() ? getNotificationPermission() : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from an external browser API on mount, not a derived-state cascade
    setPermission(current ?? 'unsupported');
    if (current === 'granted') {
      // Re-register on every visit: keeps this phone's row fresh if the
      // browser rotated its push subscription.
      registerBackgroundAlerts().then((state) => {
        if (!cancelled) setBackground(state);
      });
    } else if (!isPushSupported() && isIOS() && !isStandalone()) {
      setBackground('needs-install');
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const [testStatus, setTestStatus] = useState<string | null>(null);

  async function handleTestAlert() {
    primeAudio();
    vibrateIfSupported([300, 100, 300, 100, 300]);
    setTestStatus('sending');
    const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
    const subscription = await registration?.pushManager?.getSubscription().catch(() => null);
    const result = subscription ? await sendTestStaffAlert(subscription.endpoint) : 'not-registered';
    if (result === 'scheduled') {
      setTestStatus('Test alert coming in 5 seconds — lock the phone or switch apps now. It should pop up and buzz.');
      return;
    }
    // No background push for this phone: show the in-page version instead.
    showBrowserNotification('Test alert — Mitron Staff', 'Alerts work while this page is open.', `staff-test-${Date.now()}`);
    setTestStatus(
      result === 'disabled'
        ? 'Shown here only: background alerts are not configured on the server yet.'
        : 'Shown here only: this phone is not registered for background alerts — reload this page and try again.'
    );
  }

  async function handleEnableNotifications() {
    primeAudio();
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === 'granted') setBackground(await registerBackgroundAlerts());
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
      <button
        type="button"
        onClick={() => {
          primeAudio();
          onToggleSound(!soundOn);
        }}
        className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 transition-all ${soundOn
            ? 'border-[#ff6830]/50 bg-[#ff6830]/15 text-[#ff8a3d] shadow-[0_0_12px_rgba(230,64,26,0.15)]'
            : 'border-white/10 bg-black/40 text-zinc-400 hover:text-zinc-200'
          }`}
      >
        {soundOn ? <BellIcon className="h-3.5 w-3.5" /> : <BellOffIcon className="h-3.5 w-3.5" />}
        {soundOn ? 'Chime Alerts Enabled' : 'Chimes Muted'}
      </button>

      {background === 'needs-install' ? (
        <span className="text-[11px] text-amber-300/90">
          iPhone: tap Share → Add to Home Screen, open Mitron Staff from there, then enable alerts.
        </span>
      ) : permission !== null && permission !== 'unsupported' && permission !== 'granted' && permission !== 'denied' ? (
        <button
          type="button"
          onClick={handleEnableNotifications}
          className="rounded-xl border border-[#ff6830]/50 bg-[#ff6830]/15 px-3 py-1.5 text-[#ff8a3d] transition-colors"
        >
          Enable Phone Alerts
        </button>
      ) : null}
      {permission === 'unsupported' && background !== 'needs-install' ? (
        <span className="text-[11px] text-amber-300/90">This browser can&apos;t show notifications — open the admin in Chrome.</span>
      ) : null}
      {permission === 'denied' ? (
        <span className="text-[11px] text-amber-300/90">
          Notifications are blocked for this site — allow them in the phone&apos;s Settings → Notifications (or the browser&apos;s site settings), then reload.
        </span>
      ) : null}
      {permission === 'granted' && background === 'checking' ? (
        <span className="text-[11px] text-zinc-400">Setting up background alerts…</span>
      ) : null}
      {permission === 'granted' && background === 'on' ? (
        <span className="text-[11px] text-emerald-400">Background alerts on for this phone</span>
      ) : null}
      {permission === 'granted' && (background === 'failed' || background === 'unsupported') ? (
        <span className="text-[11px] text-amber-300/90">Alerts only while this page is open (background alerts unavailable)</span>
      ) : null}
      {permission === 'granted' ? (
        <button
          type="button"
          onClick={handleTestAlert}
          disabled={testStatus === 'sending'}
          className="rounded-xl border border-white/10 bg-white/[0.05] hover:bg-white/10 px-3 py-1.5 text-zinc-200 hover:text-white transition-colors disabled:opacity-60"
        >
          Send test alert
        </button>
      ) : null}
      {testStatus && testStatus !== 'sending' ? <span className="w-full text-[11px] text-zinc-300">{testStatus}</span> : null}
    </div>
  );
}

export function AdminOrdersDashboard({
  initialOrders,
  initialServiceRequests,
  initialAssignments,
  viewer,
}: {
  initialOrders: AdminOrder[];
  initialServiceRequests: ServiceRequestView[];
  initialAssignments: TableAssignment[];
  viewer: { id: string; role: AdminRole };
}) {
  const isCaptain = viewer.role === 'captain';
  const [assignments, setAssignments] = useState(initialAssignments);
  // A captain sees, and is alerted for, only the tables they picked today
  // (the database enforces the same — 0019_captains.sql). Managers and
  // kitchen see every table.
  const captainByTable = new Map(assignments.map((a) => [a.tableNumber, a]));
  const isMyTable = (tableNumber: string) => captainByTable.get(tableNumber)?.captainId === viewer.id;
  // Read from the realtime callbacks below, which are created once.
  const alertForTableRef = useRef<(tableNumber: string) => boolean>(() => true);
  useEffect(() => {
    alertForTableRef.current = (tableNumber) => {
      if (!isCaptain) return true;
      return assignments.some((a) => a.tableNumber === tableNumber && a.captainId === viewer.id);
    };
  }, [isCaptain, assignments, viewer.id]);

  const [orders, setOrders] = useState(initialOrders);
  const [serviceRequests, setServiceRequests] = useState(initialServiceRequests);
  const [soundOn, setSoundOn] = useState(true);
  // Corrections made by someone else, until this person dismisses them:
  // a cancelled order simply leaves the board, which is easy to miss.
  const [corrections, setCorrections] = useState<OrderChangeRow[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const knownOrderIdsRef = useRef<Set<string> | null>(null);
  const knownServiceRequestIdsRef = useRef<Set<string> | null>(null);
  const soundOnRef = useRef(soundOn);

  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  const refetch = useCallback(async () => {
    const supabase = createClient();
    try {
      const next = await fetchActiveOrders(supabase);

      if (knownOrderIdsRef.current) {
        const newlyPlaced = next.filter(
          (o) => o.status === 'placed' && !knownOrderIdsRef.current!.has(o.id) && alertForTableRef.current(o.tableNumber)
        );
        if (newlyPlaced.length > 0) {
          if (soundOnRef.current) playNewOrderChime();
          vibrateIfSupported([300, 100, 300, 100, 300]);
          for (const order of newlyPlaced) {
            showBrowserNotification(
              `New order — Table ${order.tableNumber}`,
              order.items.map((i) => `${i.quantity}× ${i.menuItemName}`).join(', '),
              // Own tag per alert: a shared tag made each new alert replace
              // the previous, unseen one on the phone.
              `new-order-${order.id}`
            );
          }
        }
      }
      knownOrderIdsRef.current = new Set(next.map((o) => o.id));
      setOrders(next);
    } catch (err) {
      console.error('Failed to refresh orders:', err);
    }
  }, []);

  const refetchServiceRequests = useCallback(async () => {
    const supabase = createClient();
    try {
      const next = await fetchPendingServiceRequests(supabase);

      if (knownServiceRequestIdsRef.current) {
        const newlyRaised = next.filter(
          (r) => !knownServiceRequestIdsRef.current!.has(r.id) && alertForTableRef.current(r.tableNumber)
        );
        if (newlyRaised.length > 0) {
          if (soundOnRef.current) playServiceRequestChime();
          vibrateIfSupported([300, 100, 300, 100, 300]);
          for (const request of newlyRaised) {
            showBrowserNotification(
              `Table ${request.tableNumber} — ${SERVICE_REQUEST_LABEL[request.type].label}`,
              'Tap to view on the live orders board.',
              `service-request-${request.id}`
            );
          }
        }
      }
      knownServiceRequestIdsRef.current = new Set(next.map((r) => r.id));
      setServiceRequests(next);
    } catch (err) {
      console.error('Failed to refresh service requests:', err);
    }
  }, []);

  useEffect(() => {
    knownOrderIdsRef.current = new Set(initialOrders.map((o) => o.id));
    knownServiceRequestIdsRef.current = new Set(initialServiceRequests.map((r) => r.id));
  }, []);

  const refetchAssignments = useCallback(async () => {
    try {
      setAssignments(await fetchTodaysAssignments(createClient()));
    } catch (err) {
      console.error('Failed to refresh table picks:', err);
    }
    // Which orders a captain may read changes with their picks.
    refetch();
    refetchServiceRequests();
  }, [refetch, refetchServiceRequests]);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('admin-orders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        refetch();
      })
      // Per-item status changes don't always change the parent order's own
      // (least-advanced-item) status — e.g. marking one of three items
      // "ready" while the other two are still "preparing" leaves the
      // order's aggregate status unchanged, so the `orders` subscription
      // above wouldn't fire. Watch order_items directly too, so every
      // per-item update from any staff device shows up here live.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
        refetch();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_changes' }, (payload) => {
        const change = payload.new as OrderChangeRow;
        if (change.changed_by === viewer.id || !alertForTableRef.current(change.table_number)) return;
        setCorrections((prev) => (prev.some((c) => c.id === change.id) ? prev : [...prev, change]));
        if (soundOnRef.current) playServiceRequestChime();
        vibrateIfSupported([300, 100, 300]);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'service_requests' }, () => {
        refetchServiceRequests();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'captain_tables' }, () => {
        refetchAssignments();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [refetch, refetchServiceRequests, refetchAssignments, viewer.id]);

  // Belt-and-suspenders for the above: if this tablet/phone was
  // backgrounded (screen locked, app-switched) for long enough that its
  // realtime socket got suspended, a status change that happened during
  // that window would otherwise never arrive — Realtime doesn't replay
  // missed events on reconnect. Force a resync on refocus.
  useRefetchOnFocus(
    useCallback(() => {
      refetch();
      refetchServiceRequests();
      refetchAssignments();
    }, [refetch, refetchServiceRequests, refetchAssignments])
  );

  function handleAcknowledgeRequest(id: string) {
    setServiceRequests((prev) => prev.filter((r) => r.id !== id));
  }

  const filterToMine = isCaptain;
  const visibleOrders = filterToMine ? orders.filter((o) => isMyTable(o.tableNumber)) : orders;
  const visibleRequests = filterToMine ? serviceRequests.filter((r) => isMyTable(r.tableNumber)) : serviceRequests;
  const myPickedTables = assignments.filter((a) => a.captainId === viewer.id).map((a) => a.tableNumber);

  const groups = groupOrdersByTable(visibleOrders);
  const placedCount = visibleOrders.filter((o) => o.status === 'placed').length;
  const readyCount = visibleOrders.filter((o) => o.status === 'ready').length;

  return (
    <div className="space-y-6">
      <div className="space-y-4 border-b border-white/10 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="display text-3xl sm:text-4xl tracking-tight text-white">Live Orders</h1>
            <p className="text-xs sm:text-sm text-zinc-400 font-medium">Real-time table orders from dining area</p>
          </div>
          <AlertsControl soundOn={soundOn} onToggleSound={setSoundOn} />
        </div>

        {actionError ? (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/40 p-3 text-xs font-medium text-rose-300">
            <span className="flex items-center gap-2">
              <WarningIcon className="h-4 w-4 shrink-0" />
              {actionError}
            </span>
            <button type="button" onClick={() => setActionError(null)} className="font-bold text-rose-200 hover:text-white cursor-pointer">
              Dismiss
            </button>
          </div>
        ) : null}

        {corrections.length > 0 ? (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/40 p-3 text-xs text-amber-100">
            <ul className="space-y-1">
              {corrections.map((c) => (
                <li key={c.id}>
                  <strong>Table {c.table_number}</strong> · #{c.order_id.slice(0, 6)} ·{' '}
                  {c.to_quantity === 0
                    ? `${c.from_quantity}× ${c.item_name} cancelled`
                    : `${c.item_name} now ${c.to_quantity}× (was ${c.from_quantity}×)`}{' '}
                  <span className="text-amber-200/70">
                    by {c.changed_by_name}: {c.reason}
                  </span>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setCorrections([])} className="shrink-0 py-1 font-bold text-amber-200 hover:text-white cursor-pointer">
              Got it
            </button>
          </div>
        ) : null}

        {isCaptain ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121215] p-3 text-xs">
            {myPickedTables.length > 0 ? (
              <span className="text-zinc-300">
                Your tables today: <span className="font-bold text-[#ff8a3d]">{myPickedTables.join(', ')}</span>
              </span>
            ) : (
              <span className="font-semibold text-amber-300">
                You haven&apos;t picked your tables today.{' '}
                <Link href="/admin/shift" className="underline">
                  Pick tables
                </Link>
              </span>
            )}
          </div>
        ) : null}

        {groups.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="glass-pill flex items-center gap-1.5 rounded-full border border-[#ff6830]/40 bg-[#ff6830]/10 px-3 py-1 text-xs font-bold text-[#ff8a3d]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#ff8a3d] shadow-[0_0_6px_#ff8a3d]" />
              {groups.length} table{groups.length === 1 ? '' : 's'} active
            </span>
            <span className="glass-pill flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-xs font-semibold text-zinc-300">
              {visibleOrders.length} order{visibleOrders.length === 1 ? '' : 's'} in progress
            </span>
            {placedCount > 0 ? (
              <span className="glass-pill flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-3 py-1 text-xs font-bold text-rose-300">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-400 shadow-[0_0_6px_#f43f5e]" />
                {placedCount} awaiting kitchen
              </span>
            ) : null}
            {readyCount > 0 ? (
              <span className="glass-pill flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#10b981]" />
                {readyCount} ready to serve
              </span>
            ) : null}
            {visibleRequests.length > 0 ? (
              <span className="glass-pill flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-xs font-bold text-sky-300">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_#38bdf8]" />
                {visibleRequests.length} request{visibleRequests.length === 1 ? '' : 's'}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {visibleRequests.length > 0 ? (
        <div className="space-y-3">
          <h2 className="text-xs font-bold tracking-widest text-[#ff8a3d] uppercase">Table Service Requests</h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {visibleRequests.map((request) => (
              <ServiceRequestCard key={request.id} request={request} onAcknowledge={handleAcknowledgeRequest} />
            ))}
          </div>
        </div>
      ) : null}

      {groups.length === 0 ? (
        <div className="mx-auto my-12 flex max-w-md flex-col items-center gap-3 rounded-3xl p-10 text-center border border-white/10 bg-[#121215] shadow-2xl">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/[0.04] border border-white/10 text-zinc-500 shadow-inner">
            <BellIcon className="h-8 w-8" />
          </div>
          <h2 className="text-lg font-bold text-zinc-100">No Active Orders</h2>
          <p className="text-xs text-zinc-400 max-w-xs leading-relaxed">
            Incoming table orders will appear here automatically with live alerts and real-time status syncing.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((group) => {
            const totalOrders = group.sittings.reduce((n, s) => n + s.length, 0);
            const hasMultipleSittings = group.sittings.length > 1;
            return (
              <div key={group.tableNumber} className="rounded-2xl border border-white/10 bg-[#121215] p-4 space-y-3 shadow-xl transition-all duration-200 hover:border-[#ff6830]/30 hover:bg-[#141418]">
                <div className="flex items-center justify-between border-b border-white/5 pb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2 w-2 rounded-full bg-[#ff8a3d] shadow-[0_0_8px_#ff8a3d]" />
                    <h2 className="display text-xl tracking-tight text-white">
                      Table {group.tableNumber}
                    </h2>
                    {captainByTable.has(group.tableNumber) ? (
                      <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                        {captainByTable.get(group.tableNumber)!.captainId === viewer.id
                          ? 'You'
                          : captainByTable.get(group.tableNumber)!.captainName}
                      </span>
                    ) : null}
                  </div>
                  <span className="glass-pill rounded-full border border-white/10 px-2.5 py-0.5 text-xs font-bold text-zinc-300">
                    {totalOrders} order{totalOrders === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="space-y-3">
                  {group.sittings.map((sitting, i) => (
                    <div key={sitting[0]?.id ?? i} className="space-y-2.5">
                      {hasMultipleSittings ? (
                        <div className="flex items-center gap-2">
                          <span className="h-px flex-1 bg-white/5" />
                          <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                            Sitting {i + 1}
                          </span>
                          <span className="h-px flex-1 bg-white/5" />
                        </div>
                      ) : null}
                      {sitting.map((order) => (
                        <OrderCard key={order.id} order={order} soundOn={soundOn} canChangeServed={viewer.role === 'manager'} onChanged={refetch} onError={setActionError} />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

