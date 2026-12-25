import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

export interface TableRunningTotal {
  totalAmount: number;
  orderCount: number;
}

/**
 * The customer status screen's "running total": everything ordered in the
 * same sitting as this order. Worked out in the database (0027), so a
 * guest never reads the table's other orders. No server-only imports: the
 * status page and its live refetches in the browser share this.
 */
export async function getTableRunningTotal(
  orderId: string,
  supabase: SupabaseClient<Database>
): Promise<TableRunningTotal> {
  const { data, error } = await supabase.rpc('table_running_total', { p_order_id: orderId });
  if (error) throw error;
  const row = data?.[0];
  return { totalAmount: Number(row?.total_amount ?? 0), orderCount: row?.order_count ?? 0 };
}
