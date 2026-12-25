'use client';

import { useState, useTransition } from 'react';
import { correctOrder } from '@/lib/actions/orderCorrections';
import type { OrderStatus } from '@/types/database';

export interface CorrectableLine {
  id: string;
  menuItemName: string;
  variantLabel: string | null;
  quantity: number;
  status: OrderStatus;
  cancelled: boolean;
}

const REASONS = ['Guest changed their mind', 'Ordered by mistake', 'Out of stock', 'Wrong dish'];

const stepButton =
  'flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-base font-bold text-zinc-100 disabled:opacity-30 cursor-pointer';

/** Lower quantities, take dishes off, or cancel the whole order. */
export function CorrectOrderPanel({
  orderId,
  lines,
  canChangeServed,
  onDone,
  onClose,
}: {
  orderId: string;
  lines: CorrectableLine[];
  /** Managers only; the database enforces the same (0029). */
  canChangeServed: boolean;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  // What this person saw when they opened the panel: if the order changes
  // underneath, saving is refused instead of applied to something else.
  const [seen] = useState(() => lines.filter((l) => !l.cancelled));
  const [target, setTarget] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const editable = (l: CorrectableLine) => canChangeServed || l.status !== 'served';
  const to = (l: CorrectableLine) => target[l.id] ?? l.quantity;
  const changes = seen.filter((l) => to(l) < l.quantity).map((l) => ({ id: l.id, from: l.quantity, to: to(l) }));
  const cancelsAll = seen.length > 0 && seen.every((l) => to(l) === 0);
  const canCancelAll = seen.every(editable);

  function handleSave() {
    if (cancelsAll && !window.confirm('Cancel this whole order? This can’t be undone.')) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await correctOrder(orderId, changes, reason);
        if (result.error) {
          setError(result.error);
          return;
        }
        await onDone();
        onClose();
      } catch {
        setError('Could not change the order. Check your connection.');
      }
    });
  }

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-amber-500/30 bg-black/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-bold text-amber-200">Correct this order</p>
        {canCancelAll ? (
          <button
            type="button"
            onClick={() => setTarget(Object.fromEntries(seen.map((l) => [l.id, 0])))}
            className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-bold text-rose-300 cursor-pointer"
          >
            Cancel all
          </button>
        ) : null}
      </div>

      <ul className="space-y-2">
        {seen.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-2 text-xs">
            <span className={`min-w-0 font-semibold ${to(l) === 0 ? 'text-rose-300 line-through' : 'text-zinc-100'}`}>
              {l.menuItemName}
              {l.variantLabel ? <span className="text-zinc-400"> ({l.variantLabel})</span> : null}
            </span>
            {editable(l) ? (
              <span className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  aria-label={`One less ${l.menuItemName}`}
                  disabled={to(l) === 0}
                  onClick={() => setTarget((t) => ({ ...t, [l.id]: to(l) - 1 }))}
                  className={stepButton}
                >
                  −
                </button>
                <span className="w-6 text-center text-sm font-extrabold text-white">{to(l)}</span>
                <button
                  type="button"
                  aria-label={`One more ${l.menuItemName}`}
                  disabled={to(l) >= l.quantity}
                  onClick={() => setTarget((t) => ({ ...t, [l.id]: to(l) + 1 }))}
                  className={stepButton}
                >
                  +
                </button>
              </span>
            ) : (
              <span className="shrink-0 text-[11px] text-zinc-500">Served · ask a manager</span>
            )}
          </li>
        ))}
      </ul>

      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
              className={`rounded-full border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                reason === r ? 'border-[#ff6830]/60 bg-[#ff6830]/20 text-[#ff8a3d]' : 'border-white/10 bg-white/[0.05] text-zinc-300'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
          aria-label="Reason"
          placeholder="Or type a reason"
          className="w-full rounded-lg border border-white/10 bg-black/60 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#ff8a3d]"
        />
      </div>

      {error ? (
        <p role="alert" className="text-xs font-medium text-rose-300">
          {error}
        </p>
      ) : null}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={isPending}
          className="rounded-lg border border-white/10 bg-white/[0.06] px-3 py-2 text-xs font-semibold text-zinc-300 cursor-pointer"
        >
          Close
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={isPending || changes.length === 0 || reason.trim().length < 2}
          className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40 cursor-pointer"
        >
          {isPending ? 'Saving…' : cancelsAll ? 'Cancel order' : 'Save correction'}
        </button>
      </div>
    </div>
  );
}
