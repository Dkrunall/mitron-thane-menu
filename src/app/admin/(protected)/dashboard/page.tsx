import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCurrentAdmin } from '@/lib/data/admin';
import { fetchActiveOrders } from '@/lib/data/adminOrders';
import { fetchPendingServiceRequests } from '@/lib/data/serviceRequests';
import { fetchTodaysAssignments } from '@/lib/data/captainTables';
import { AdminOrdersDashboard } from '@/components/admin/AdminOrdersDashboard';

export default async function AdminDashboardPage() {
  const admin = await getCurrentAdmin();
  if (!admin) redirect('/admin/login');

  const supabase = await createClient();
  const [initialOrders, initialServiceRequests, initialAssignments] = await Promise.all([
    fetchActiveOrders(supabase),
    fetchPendingServiceRequests(supabase),
    fetchTodaysAssignments(supabase),
  ]);

  return (
    <AdminOrdersDashboard
      initialOrders={initialOrders}
      initialServiceRequests={initialServiceRequests}
      initialAssignments={initialAssignments}
      viewer={{ id: admin.id, role: admin.role }}
    />
  );
}
