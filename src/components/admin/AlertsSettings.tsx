'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { throwIfActionError } from '@/lib/actions/errors';
import {
  removeStaffDevice,
  saveAlertPrefs,
  sendStaffAnnouncement,
  sendTestStaffAlert,
  type AlertPrefsInput,
} from '@/lib/actions/push';
import { getNotificationPermission, isNotificationSupported, primeAudio, requestNotificationPermission } from '@/lib/alerts';
import {
  currentEndpoint,
  forgetThisDevice,
  isIOS,
  isStandalone,
  registerBackgroundAlerts,
  type BackgroundState,
} from '@/lib/push/staffDevice';
import { isPushSupported } from '@/lib/push/subscribeClient';
import type { AdminRole, NotificationEvent, NotificationJobStatus } from '@/types/database';

export interface DeviceRow {
  id: string;
  label: string;
  lastSeenAt: string;
  lastSuccessAt: string | null;
  failureCount: number;
}

export interface StaffDevices {
  id: string;
  name: string;
  role: AdminRole;
  devices: DeviceRow[];
}

export interface AlertLogRow {
  id: string;
  event: NotificationEvent;
  title: string;
  status: NotificationJobStatus;
  delivered: number;
  failed: number;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

const card = 'rounded-2xl border border-white/10 bg-[#121215] p-4 sm:p-5 shadow-xl space-y-3';
const heading = 'text-xs font-bold tracking-wider text-[#ff8a3d] uppercase';

function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function AlertsSettings({
  role,
  myDevices,
  prefs,
  team,
  log,
}: {
  role: AdminRole;
  myDevices: (DeviceRow & { endpoint: string })[];
  prefs: AlertPrefsInput;
  team: StaffDevices[] | null;
  log: AlertLogRow[] | null;
}) {
  const [thisEndpoint, setThisEndpoint] = useState<string | null>(null);
  const refreshEndpoint = useCallback(() => {
    void currentEndpoint().then(setThisEndpoint);
  }, []);
  useEffect(refreshEndpoint, [refreshEndpoint]);

  return (
    <div className="space-y-5">
      <ThisPhone onChanged={refreshEndpoint} />
      <AlertChoices role={role} initial={prefs} />
      <DeviceList
        title="My devices"
        empty="No phone gets your alerts yet. Turn them on above, on each phone you use."
        devices={myDevices}
        thisEndpoint={thisEndpoint}
      />
      {team ? <AnnouncementForm /> : null}
      {team ? <TeamDevices team={team} /> : null}
      {log ? <AlertLog log={log} /> : null}
    </div>
  );
}

function ThisPhone({ onChanged }: { onChanged: () => void }) {
  const router = useRouter();
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported' | null>(null);
  const [background, setBackground] = useState<BackgroundState>('checking');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const current = isNotificationSupported() ? getNotificationPermission() : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a browser setting once on mount
    setPermission(current ?? 'unsupported');
    if (current === 'granted') {
      registerBackgroundAlerts().then((state) => {
        if (cancelled) return;
        setBackground(state);
        if (state === 'on') onChanged();
      });
    } else if (!isPushSupported() && isIOS() && !isStandalone()) {
      setBackground('needs-install');
    } else {
      setBackground('unsupported');
    }
    return () => {
      cancelled = true;
    };
  }, [onChanged]);

  async function turnOn() {
    primeAudio();
    setBusy(true);
    setMessage(null);
    const result = await requestNotificationPermission();
    setPermission(result);
    if (result === 'granted') {
      const state = await registerBackgroundAlerts();
      setBackground(state);
      if (state === 'on') {
        onChanged();
        router.refresh();
      }
    }
    setBusy(false);
  }

  async function turnOff() {
    setBusy(true);
    await forgetThisDevice();
    setBackground('unsupported');
    setMessage('Alerts are off on this phone. Turn them on again any time.');
    setBusy(false);
    onChanged();
    router.refresh();
  }

  async function test() {
    primeAudio();
    setBusy(true);
    const endpoint = await currentEndpoint();
    const result = endpoint ? await sendTestStaffAlert(endpoint) : 'not-registered';
    setMessage(
      result === 'scheduled'
        ? 'Test alert coming in 5 seconds. Lock the phone now: it should pop up and buzz.'
        : result === 'disabled'
          ? 'Background alerts are not set up on the server yet (VAPID keys or service key missing).'
          : 'This phone is not registered yet. Tap "Turn on alerts" first.'
    );
    setBusy(false);
  }

  const on = permission === 'granted' && background === 'on';

  return (
    <div className={card}>
      <h2 className={heading}>This phone</h2>
      {background === 'needs-install' ? (
        <div className="space-y-1 text-sm text-zinc-200">
          <p className="font-semibold">iPhone: alerts only work from the Home Screen app.</p>
          <p className="text-xs text-zinc-400">
            In Safari tap Share → Add to Home Screen, open <b>Mitron Staff</b> from the Home Screen, sign in, then come back
            here and tap Turn on alerts. Needs iOS 16.4 or newer.
          </p>
        </div>
      ) : permission === 'denied' ? (
        <p className="text-sm text-amber-300/90">
          Notifications are blocked for this site. Allow them in the phone&apos;s Settings → Notifications (or the
          browser&apos;s site settings), then reload this page.
        </p>
      ) : permission === 'unsupported' ? (
        <p className="text-sm text-amber-300/90">This browser can&apos;t show notifications. Use Chrome on Android, or the Home Screen app on iPhone.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-sm font-bold ${on ? 'text-emerald-400' : 'text-zinc-300'}`}>
            {on
              ? 'On: this phone gets alerts even when the app is closed.'
              : permission === 'granted' && background === 'checking'
                ? 'Checking…'
                : permission === 'granted' && background === 'failed'
                  ? 'Could not register this phone. Check the connection and try again.'
                  : 'Off on this phone.'}
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!on && background !== 'needs-install' && permission !== 'denied' && permission !== 'unsupported' ? (
          <button type="button" onClick={turnOn} disabled={busy} className="rounded-xl border border-[#ff6830]/50 bg-[#ff6830]/15 px-3.5 py-2 text-xs font-bold text-[#ff8a3d] disabled:opacity-60">
            Turn on alerts
          </button>
        ) : null}
        {on ? (
          <>
            <button type="button" onClick={test} disabled={busy} className="rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-2 text-xs font-bold text-zinc-100 disabled:opacity-60">
              Send test alert
            </button>
            <button type="button" onClick={turnOff} disabled={busy} className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3.5 py-2 text-xs font-bold text-rose-300 disabled:opacity-60">
              Turn off on this phone
            </button>
          </>
        ) : null}
      </div>
      {message ? <p className="text-xs text-zinc-300">{message}</p> : null}
      <p className="text-[11px] text-zinc-500">
        Android: works in Chrome without installing. Keep battery saver from restricting Chrome. Signing out turns alerts off on this phone.
      </p>
    </div>
  );
}

const CHOICES: { key: keyof AlertPrefsInput; label: string; hint: (role: AdminRole) => string }[] = [
  { key: 'newOrders', label: 'New orders', hint: (r) => (r === 'captain' ? 'At the tables you picked today' : 'Every table') },
  { key: 'serviceRequests', label: 'Call waiter & bill', hint: (r) => (r === 'captain' ? 'At the tables you picked today' : 'Every table') },
  { key: 'orderReady', label: 'Food ready to serve', hint: (r) => (r === 'kitchen' ? 'Kitchen does not get these' : r === 'captain' ? 'Your tables' : 'Every table') },
  { key: 'announcements', label: 'Manager announcements', hint: () => 'Messages to all staff' },
];

function AlertChoices({ role, initial }: { role: AdminRole; initial: AlertPrefsInput }) {
  const [prefs, setPrefs] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function toggle(key: keyof AlertPrefsInput) {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setError(null);
    startTransition(async () => {
      try {
        throwIfActionError(await saveAlertPrefs(next));
      } catch (err) {
        setPrefs(prefs);
        setError(errorText(err, 'Could not save.'));
      }
    });
  }

  return (
    <div className={card}>
      <h2 className={heading}>What I get</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {CHOICES.map((c) => (
          <button
            key={c.key}
            type="button"
            role="switch"
            aria-checked={prefs[c.key]}
            onClick={() => toggle(c.key)}
            disabled={isPending}
            className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-left disabled:opacity-70"
          >
            <span>
              <span className="block text-sm font-bold text-zinc-100">{c.label}</span>
              <span className="block text-[11px] text-zinc-500">{c.hint(role)}</span>
            </span>
            <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors ${prefs[c.key] ? 'bg-emerald-500' : 'bg-zinc-700'}`}>
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${prefs[c.key] ? 'translate-x-5' : ''}`} />
            </span>
          </button>
        ))}
      </div>
      {error ? <p className="text-xs font-bold text-rose-400">{error}</p> : null}
    </div>
  );
}

function DeviceLine({ device, isThis, onRemoved }: { device: DeviceRow; isThis: boolean; onRemoved: () => void }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function remove() {
    startTransition(async () => {
      try {
        throwIfActionError(await removeStaffDevice(device.id));
        onRemoved();
      } catch (err) {
        setError(errorText(err, 'Could not remove.'));
      }
    });
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-black/30 px-3 py-2">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-zinc-100">
          {device.label}
          {isThis ? <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-400">This phone</span> : null}
        </p>
        <p className="text-[11px] text-zinc-500">
          Opened {timeAgo(device.lastSeenAt)} · last alert delivered {timeAgo(device.lastSuccessAt)}
          {device.failureCount > 0 ? <span className="text-amber-300"> · {device.failureCount} failed in a row</span> : null}
        </p>
        {error ? <p className="text-[11px] text-rose-400">{error}</p> : null}
      </div>
      <button type="button" onClick={remove} disabled={isPending} className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-2.5 py-1 text-[11px] font-bold text-rose-300 disabled:opacity-60">
        {isPending ? 'Removing…' : 'Remove'}
      </button>
    </li>
  );
}

function DeviceList({
  title,
  empty,
  devices,
  thisEndpoint,
}: {
  title: string;
  empty: string;
  devices: (DeviceRow & { endpoint: string })[];
  thisEndpoint: string | null;
}) {
  const router = useRouter();
  return (
    <div className={card}>
      <h2 className={heading}>{title}</h2>
      {devices.length === 0 ? (
        <p className="text-sm text-zinc-400">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {devices.map((d) => (
            <DeviceLine key={d.id} device={d} isThis={d.endpoint === thisEndpoint} onRemoved={() => router.refresh()} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AnnouncementForm() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function send(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    startTransition(async () => {
      try {
        throwIfActionError(await sendStaffAnnouncement(title, body));
        setTitle('');
        setBody('');
        setStatus('Sent to every staff phone with alerts on.');
        router.refresh();
      } catch (err) {
        setStatus(errorText(err, 'Could not send.'));
      }
    });
  }

  return (
    <form onSubmit={send} className={card}>
      <h2 className={heading}>Announcement to all staff</h2>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={60}
        placeholder='Title, e.g. "Kitchen closing in 15 min"'
        className="w-full rounded-xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#ff6830]/50"
      />
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={200}
        rows={2}
        placeholder="Message (shows on lock screens, so no guest or payment details)"
        className="w-full rounded-xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#ff6830]/50"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={isPending} className="rounded-xl bg-[#ff6830] px-4 py-2 text-xs font-extrabold text-black disabled:opacity-60">
          {isPending ? 'Sending…' : 'Send announcement'}
        </button>
        {status ? <span className="text-xs text-zinc-300">{status}</span> : null}
      </div>
    </form>
  );
}

function TeamDevices({ team }: { team: StaffDevices[] }) {
  const router = useRouter();
  const withDevices = team.filter((s) => s.devices.length > 0);
  const without = team.filter((s) => s.devices.length === 0);
  return (
    <div className={card}>
      <h2 className={heading}>Staff devices</h2>
      {withDevices.length === 0 ? <p className="text-sm text-zinc-400">Nobody has turned alerts on yet.</p> : null}
      <div className="space-y-3">
        {withDevices.map((s) => (
          <div key={s.id} className="space-y-1.5">
            <p className="text-sm font-bold text-zinc-100">
              {s.name} <span className="text-[11px] font-semibold uppercase text-zinc-500">{s.role}</span>
            </p>
            <ul className="space-y-1.5">
              {s.devices.map((d) => (
                <DeviceLine key={d.id} device={d} isThis={false} onRemoved={() => router.refresh()} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      {without.length > 0 ? (
        <p className="text-xs text-amber-300/90">
          No alerts on any phone: {without.map((s) => s.name).join(', ')}
        </p>
      ) : null}
    </div>
  );
}

const EVENT_LABEL: Record<NotificationEvent, string> = {
  new_order: 'New order',
  order_corrected: 'Order changed',
  service_request: 'Waiter / bill',
  order_ready: 'Ready to serve',
  announcement: 'Announcement',
  order_status: 'Guest update',
  test: 'Test',
};

function AlertLog({ log }: { log: AlertLogRow[] }) {
  return (
    <div className={card}>
      <h2 className={heading}>Recent alerts</h2>
      {log.length === 0 ? (
        <p className="text-sm text-zinc-400">No alerts sent yet.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {log.map((j) => (
            <li key={j.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2">
              <span className="min-w-0 text-sm text-zinc-100">
                <span className="mr-2 text-[11px] font-bold uppercase text-zinc-500">{EVENT_LABEL[j.event] ?? j.event}</span>
                {j.title}
              </span>
              <span className="text-[11px] text-zinc-400">
                {timeAgo(j.createdAt)} ·{' '}
                <span className={j.status === 'done' ? 'text-emerald-400' : j.status === 'failed' ? 'text-rose-400' : 'text-amber-300'}>
                  {j.status === 'done' ? 'sent' : j.status === 'failed' ? 'failed' : 'retrying'}
                </span>{' '}
                · {j.delivered} delivered{j.failed > 0 ? `, ${j.failed} failed` : ''}
                {j.attempts > 1 ? ` · ${j.attempts} tries` : ''}
                {j.lastError && j.status !== 'done' ? <span className="block text-zinc-500">{j.lastError.slice(0, 120)}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
