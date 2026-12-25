'use client';

import { throwIfActionError } from '@/lib/actions/errors';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createGuestClient } from '@/lib/supabase/guest';
import { useGuestLive } from '@/lib/useGuestLive';
import { useRefetchOnFocus } from '@/lib/useRefetchOnFocus';
import { createServiceRequest } from '@/lib/actions/serviceRequests';
import { BellIcon, CheckIcon, DocumentIcon, WarningIcon } from '@/components/icons';
import type { ServiceRequestType } from '@/types/database';

const POLL_MS = 20 * 1000;

/**
 * Table-shared, realtime-synced "Call Waiter" / "Request Bill" buttons —
 * same pattern as the shared cart: any guest's device at the table sees
 * the pending state the instant anyone (including staff, via Acknowledge)
 * changes it, so nobody double-taps a request that's already in flight.
 */
export function ServiceRequestButtons({ tableNumber }: { tableNumber: string }) {
  const [pending, setPending] = useState<Record<ServiceRequestType, boolean>>({
    call_waiter: false,
    request_bill: false,
  });
  const [error, setError] = useState<string | null>(null);

  const supabase = useMemo(() => createGuestClient({ table: tableNumber }), [tableNumber]);
  const [tableId, setTableId] = useState<string | null>(null);
  // While a tap is being sent, a re-read must not flip the button back.
  const sendingRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from('tables')
      .select('id')
      .eq('table_number', tableNumber)
      .eq('is_active', true)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setTableId(data.id);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, tableNumber]);

  const refetch = useCallback(async () => {
    if (!tableId) return;
    const { data, error } = await supabase
      .from('service_requests')
      .select('type')
      .eq('table_id', tableId)
      .eq('status', 'pending');
    if (error || sendingRef.current > 0) return;
    const types = new Set(data.map((r) => r.type));
    setPending({ call_waiter: types.has('call_waiter'), request_bill: types.has('request_bill') });
  }, [supabase, tableId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);
  useRefetchOnFocus(refetch);
  useGuestLive(supabase, tableId ? `guest-requests:${tableId}` : null, refetch, POLL_MS);

  async function handleRequest(type: ServiceRequestType) {
    if (pending[type]) return;
    setError(null);
    setPending((prev) => ({ ...prev, [type]: true }));
    sendingRef.current += 1;
    try {
      throwIfActionError(await createServiceRequest(tableNumber, type));
    } catch {
      setPending((prev) => ({ ...prev, [type]: false }));
      setError('Could not reach the kitchen. Please ask a staff member directly.');
    } finally {
      sendingRef.current -= 1;
    }
  }

  return (
    <div className="space-y-2.5">
      {/* Primary "Call for service" button matching reference design */}
      <button
        type="button"
        onClick={() => handleRequest('call_waiter')}
        disabled={pending.call_waiter}
        className={`w-full rounded-2xl border py-3.5 px-5 flex items-center justify-center gap-2.5 font-bold text-sm transition-all cursor-pointer ${
          pending.call_waiter
            ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300 cursor-default'
            : 'border-[#ff6830]/40 bg-[#161212] hover:bg-[#1f1614] text-[#ff8a3d] active:scale-[0.99] shadow-sm'
        }`}
      >
        {pending.call_waiter ? (
          <>
            <CheckIcon className="h-4 w-4 text-emerald-400" />
            <span>Waiter Notified</span>
          </>
        ) : (
          <>
            <BellIcon className="h-4 w-4 text-[#ff8a3d]" />
            <span>Call for service</span>
          </>
        )}
      </button>

      {/* Secondary "Request Bill" button */}
      <button
        type="button"
        onClick={() => handleRequest('request_bill')}
        disabled={pending.request_bill}
        className={`w-full rounded-2xl border py-2.5 px-4 flex items-center justify-center gap-2 font-bold text-xs text-zinc-400 transition-all cursor-pointer ${
          pending.request_bill
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 cursor-default'
            : 'border-white/[0.07] bg-[#121215] hover:bg-[#18181f] text-zinc-300 hover:text-white active:scale-[0.99]'
        }`}
      >
        {pending.request_bill ? (
          <>
            <CheckIcon className="h-3.5 w-3.5 text-emerald-400" />
            <span>Bill Requested</span>
          </>
        ) : (
          <>
            <DocumentIcon className="h-3.5 w-3.5 text-zinc-400" />
            <span>Request Bill</span>
          </>
        )}
      </button>

      {error ? (
        <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-rose-400 pt-1">
          <WarningIcon className="h-4 w-4 shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

