import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/** One table picked by a captain for today's shift (see 0019_captains.sql). */
export interface TableAssignment {
  tableId: string;
  tableNumber: string;
  captainId: string;
  captainName: string;
}

/** Today's picks (the shift day rolls over at 6 AM India time). Staff only. */
export async function fetchTodaysAssignments(supabase: SupabaseClient<Database>): Promise<TableAssignment[]> {
  const { data, error } = await supabase.rpc('todays_captain_tables');
  if (error) throw error;
  return (data ?? []).map((r) => ({
    tableId: r.table_id,
    tableNumber: r.table_number,
    captainId: r.captain_id,
    captainName: r.captain_name,
  }));
}
