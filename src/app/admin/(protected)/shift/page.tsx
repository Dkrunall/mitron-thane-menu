import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCurrentAdmin, staffDisplayName } from '@/lib/data/admin';
import { getAllTables } from '@/lib/data/adminTables';
import { fetchTodaysAssignments } from '@/lib/data/captainTables';
import { ShiftTables } from '@/components/admin/ShiftTables';

export default async function ShiftTablesPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect('/admin/login');
  if (admin.role !== 'captain' && admin.role !== 'manager') redirect('/admin/dashboard');

  const supabase = await createClient();
  const [tables, assignments, captainsResult] = await Promise.all([
    getAllTables(),
    fetchTodaysAssignments(supabase),
    supabase.from('admin_users').select('id, name, email').eq('role', 'captain'),
  ]);
  if (captainsResult.error) throw captainsResult.error;
  const captains = (captainsResult.data ?? [])
    .map((c) => ({ id: c.id, name: staffDisplayName(c) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-5">
        <h1 className="display text-3xl sm:text-4xl tracking-tight text-white">
          {admin.role === 'captain' ? 'My Tables Today' : "Today's Tables"}
        </h1>
        <p className="text-xs sm:text-sm text-zinc-400 font-medium mt-0.5">
          {admin.role === 'captain'
            ? 'Tap the tables you are handling today. Only you will see orders and get alerts for these tables.'
            : 'Which captain is handling each table today. Picks reset every morning at 6 AM.'}
        </p>
      </div>
      <ShiftTables
        viewer={{ id: admin.id, role: admin.role }}
        tables={tables.filter((t) => t.isActive)}
        assignments={assignments}
        captains={captains}
      />
    </div>
  );
}
