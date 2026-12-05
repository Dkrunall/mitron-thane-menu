import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';
import { getCurrentAdmin, staffDisplayName } from '@/lib/data/admin';
import { AlertsSettings, type AlertLogRow, type DeviceRow, type StaffDevices } from '@/components/admin/AlertsSettings';

export default async function AdminAlertsPage() {
  const me = await getCurrentAdmin();
  if (!me) redirect('/admin/login');
  const isManager = me.role === 'manager';
  const supabase = await createClient();

  const [mineResult, prefsResult] = await Promise.all([
    supabase
      .from('staff_push_subscriptions')
      .select('id, endpoint, device_label, last_seen_at, last_success_at, failure_count')
      .eq('user_id', me.id)
      .order('last_seen_at', { ascending: false }),
    supabase.from('staff_notification_prefs').select('*').eq('user_id', me.id).maybeSingle(),
  ]);
  if (mineResult.error) throw mineResult.error;

  const myDevices: (DeviceRow & { endpoint: string })[] = (mineResult.data ?? []).map((d) => ({
    id: d.id,
    endpoint: d.endpoint,
    label: d.device_label ?? 'Unnamed device',
    lastSeenAt: d.last_seen_at,
    lastSuccessAt: d.last_success_at,
    failureCount: d.failure_count,
  }));
  const p = prefsResult.data;
  const prefs = {
    newOrders: p?.new_orders ?? true,
    serviceRequests: p?.service_requests ?? true,
    orderReady: p?.order_ready ?? true,
    announcements: p?.announcements ?? true,
  };

  let team: StaffDevices[] = [];
  let log: AlertLogRow[] = [];
  if (isManager) {
    const service = createServiceClient();
    const [devicesResult, staffResult, logResult] = await Promise.all([
      supabase
        .from('staff_push_subscriptions')
        .select('id, user_id, device_label, last_seen_at, last_success_at, failure_count')
        .order('last_seen_at', { ascending: false }),
      supabase.from('admin_users').select('id, email, name, role'),
      service
        ? service
            .from('notification_jobs')
            .select('id, event, title, status, delivered, failed, attempts, last_error, created_at')
            .order('created_at', { ascending: false })
            .limit(40)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (devicesResult.error) throw devicesResult.error;
    if (staffResult.error) throw staffResult.error;
    if (logResult.error) console.error('alerts page: could not read the alert log:', logResult.error.message);

    team = (staffResult.data ?? [])
      .map((s) => ({
        id: s.id,
        name: staffDisplayName(s),
        role: s.role,
        devices: (devicesResult.data ?? [])
          .filter((d) => d.user_id === s.id)
          .map((d) => ({
            id: d.id,
            label: d.device_label ?? 'Unnamed device',
            lastSeenAt: d.last_seen_at,
            lastSuccessAt: d.last_success_at,
            failureCount: d.failure_count,
          })),
      }))
      .sort((a, b) => Number(b.devices.length > 0) - Number(a.devices.length > 0) || a.name.localeCompare(b.name));

    log = (logResult.data ?? []).map((j) => ({
      id: j.id,
      event: j.event,
      title: j.title,
      status: j.status,
      delivered: j.delivered,
      failed: j.failed,
      attempts: j.attempts,
      lastError: j.last_error,
      createdAt: j.created_at,
    }));
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-5">
        <h1 className="display text-3xl sm:text-4xl tracking-tight text-white">Alerts</h1>
        <p className="text-xs sm:text-sm text-zinc-400 font-medium mt-0.5">
          Phone alerts for new orders, waiter calls and food ready to serve — even with the app closed.
        </p>
      </div>
      <AlertsSettings
        role={me.role}
        myDevices={myDevices}
        prefs={prefs}
        team={isManager ? team : null}
        log={isManager ? log : null}
      />
    </div>
  );
}
