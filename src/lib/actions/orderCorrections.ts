'use server';

import { createClient } from '@/lib/supabase/server';
import { ActionError, toActionResult, type ActionResult } from '@/lib/actions/errors';
import { notifyOrderCorrected, runAndNotifyOnStatusChange } from '@/lib/push/notify';

export interface OrderLineChange {
  id: string;
  /** Quantity the person saw; the change is refused if it moved since. */
  from: number;
  /** New, lower quantity; 0 takes the dish off the order. */
  to: number;
}

const MESSAGES: Record<string, string> = {
  not_allowed: 'You can only correct orders for your own tables.',
  reason_needed: 'Choose or type a reason.',
  bad_change: 'Quantities can only be lowered. To add something, place a new order.',
  order_changed: 'Someone else just changed this order. Check it and try again.',
  already_served: 'That dish is already served. Ask a manager to correct it.',
};

/**
 * Cancels dishes or lowers quantities on an order, all or nothing. An order
 * with nothing left on it is cancelled. Who may do what is enforced by
 * correct_order() (0029_order_corrections.sql), which also records it.
 */
export async function correctOrder(orderId: string, changes: OrderLineChange[], reason: string): Promise<ActionResult> {
  return toActionResult(
    async () => {
      const supabase = await createClient();
      // Cancelling the slowest dish can make the rest of the order "ready".
      const cancelled = await runAndNotifyOnStatusChange(supabase, orderId, async () => {
        const { data, error } = await supabase.rpc('correct_order', {
          p_order_id: orderId,
          p_items: changes.map(({ id, from, to }) => ({ id, from, to })),
          p_reason: reason,
        });
        if (error) {
          const message = MESSAGES[error.message];
          throw message ? new ActionError(message) : error;
        }
        return data;
      });
      await notifyOrderCorrected(supabase, orderId, cancelled);
    },
    'Could not change the order. Please try again.',
    'correctOrder'
  );
}
