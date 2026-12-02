'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { getCurrentAdmin } from '@/lib/data/admin';
import { ActionError, toActionResult, type ActionResult } from '@/lib/actions/errors';

const GENERIC_FAILURE_MESSAGE = 'Could not save the table. Please try again.';

/**
 * Puts a table on a captain for today, or frees it (captainId = null).
 * A captain can take a free table for themselves and free their own; only
 * a manager can move a table another captain already has. The database
 * enforces the same rules (0019_captains.sql).
 */
export async function setTableCaptain(tableId: string, captainId: string | null): Promise<ActionResult> {
  return toActionResult(() => setTableCaptainUnsafe(tableId, captainId), GENERIC_FAILURE_MESSAGE, 'setTableCaptain');
}

async function setTableCaptainUnsafe(tableId: string, captainId: string | null) {
  const admin = await getCurrentAdmin();
  if (!admin) throw new ActionError('You must be signed in.');
  if (admin.role !== 'manager' && admin.role !== 'captain') throw new ActionError('Only captains and managers can pick tables.');
  if (admin.role === 'captain' && captainId !== null && captainId !== admin.id) {
    throw new ActionError('You can only pick tables for yourself.');
  }

  const supabase = await createClient();

  if (captainId === null) {
    let query = supabase.from('captain_tables').delete().eq('table_id', tableId);
    if (admin.role === 'captain') query = query.eq('captain_id', admin.id);
    const { error } = await query;
    if (error) throw error;
  } else {
    const { data: captain, error: captainError } = await supabase
      .from('admin_users')
      .select('id')
      .eq('id', captainId)
      .eq('role', 'captain')
      .maybeSingle();
    if (captainError) throw captainError;
    if (!captain) throw new ActionError('That captain no longer exists.');

    const { data: table, error: tableError } = await supabase
      .from('tables')
      .select('id')
      .eq('id', tableId)
      .eq('is_active', true)
      .maybeSingle();
    if (tableError) throw tableError;
    if (!table) throw new ActionError('That table is not in use.');

    if (admin.role === 'captain') {
      const { data: picks, error: picksError } = await supabase.rpc('todays_captain_tables');
      if (picksError) throw picksError;
      const current = (picks ?? []).find((p) => p.table_id === tableId);
      if (current && current.captain_id !== admin.id) {
        throw new ActionError(`${current.table_number} is with ${current.captain_name} today. Ask a manager to move it.`);
      }
    }

    const { error } = await supabase
      .from('captain_tables')
      .upsert({ table_id: tableId, captain_id: captainId }, { onConflict: 'table_id' });
    if (error) throw error;
  }

  revalidatePath('/admin/shift');
}

/** "Clear my tables": frees every table this captain picked. */
export async function clearMyTables(): Promise<ActionResult> {
  return toActionResult(
    async () => {
      const admin = await getCurrentAdmin();
      if (!admin || admin.role !== 'captain') throw new ActionError('Only captains can do this.');
      const supabase = await createClient();
      const { error } = await supabase.from('captain_tables').delete().eq('captain_id', admin.id);
      if (error) throw error;
      revalidatePath('/admin/shift');
    },
    GENERIC_FAILURE_MESSAGE,
    'clearMyTables'
  );
}
