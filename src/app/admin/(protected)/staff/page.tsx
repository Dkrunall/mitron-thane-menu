import { createClient } from '@/lib/supabase/server';
import { requireManagerOrRedirect } from '@/lib/actions/requireManager';
import { staffDisplayName } from '@/lib/data/admin';
import { StaffManager } from '@/components/admin/StaffManager';

const ROLE_ORDER = { manager: 0, captain: 1, kitchen: 2 } as const;

export default async function AdminStaffPage() {
  const me = await requireManagerOrRedirect();
  const supabase = await createClient();
  const { data, error } = await supabase.from('admin_users').select('id, email, role, name');
  if (error) throw error;
  const staff = (data ?? [])
    .map((s) => ({ id: s.id, email: s.email, role: s.role, name: staffDisplayName(s) }))
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-5">
        <h1 className="display text-3xl sm:text-4xl tracking-tight text-white">Staff</h1>
        <p className="text-xs sm:text-sm text-zinc-400 font-medium mt-0.5">
          Logins for managers, captains and kitchen. Captains pick their tables each day under Today&apos;s Tables.
        </p>
      </div>
      <StaffManager staff={staff} myId={me.id} />
    </div>
  );
}
