'use client';

import { useState } from 'react';
import { formatPrice } from '@/lib/format';
import { ORDER_STATUS_LABEL } from '@/lib/orderStatus';
import type { OrderHistoryEntry } from '@/lib/data/orderHistory';
import { CorrectOrderPanel } from './CorrectOrderPanel';

const STATUS_STYLE: Record<string, string> = {
  placed: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  preparing: 'border-[#ff6830]/50 bg-[#ff6830]/15 text-[#ff8a3d]',
  ready: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  served: 'border-white/10 bg-zinc-900 text-zinc-400',
};

export function OrderHistoryRow({
  order,
  sittingLabel,
  onChanged,
}: {
  order: OrderHistoryEntry;
  sittingLabel?: string;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [correcting, setCorrecting] = useState(false);

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#121215] shadow-lg transition-all duration-200 hover:border-white/20 hover:bg-[#141418]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full flex-wrap items-center gap-3 p-4 text-left cursor-pointer"
      >
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-bold text-white text-base">
            Table {order.tableNumber}
          </span>
          {sittingLabel ? (
            <span className="rounded-full border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
              {sittingLabel}
            </span>
          ) : null}
          <span className={`rounded-lg border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${order.cancelled ? 'border-rose-500/40 bg-rose-950/40 text-rose-300' : STATUS_STYLE[order.status] ?? ''}`}>
            {order.cancelled ? 'Cancelled' : ORDER_STATUS_LABEL[order.status]}
          </span>
          <span className="text-xs text-zinc-400 font-medium">
            {new Date(order.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
        </div>
        <div className="flex items-center gap-3 ml-auto">
          <span className="text-sm sm:text-base font-extrabold text-[#f97316]">{formatPrice(order.total)}</span>
          <span className="text-xs text-zinc-400 font-bold">{open ? '▲' : '▼'}</span>
        </div>
      </button>

      {open ? (
        <div className="space-y-2 border-t border-white/5 bg-black/40 p-4">
          {order.items.map((item) => (
            <div key={item.id} className={`flex items-start justify-between gap-3 text-xs text-zinc-200 ${item.cancelled ? 'line-through opacity-50' : ''}`}>
              <div>
                <span className="font-extrabold text-[#ff8a3d]">{item.quantity}×</span>{' '}
                <span className="font-bold text-zinc-100">{item.menuItemName}</span>
                {item.variantLabel ? <span className="text-zinc-400 font-medium"> ({item.variantLabel})</span> : null}
                {item.addons ? <span className="text-[#ff8a3d] font-semibold"> + {item.addons}</span> : null}
                {item.notes ? <p className="text-[11px] text-[#f37540]/90 italic font-medium">&ldquo;{item.notes}&rdquo;</p> : null}
              </div>
              <span className="font-extrabold text-[#f97316]">{formatPrice(item.priceAtOrder * item.quantity)}</span>
            </div>
          ))}

          {order.changes.length > 0 ? (
            <ul className="space-y-1 border-t border-white/5 pt-2 text-[11px] text-amber-200/80">
              {order.changes.map((c) => (
                <li key={c.id}>
                  {c.to === 0 ? `${c.from}× ${c.itemName} cancelled` : `${c.itemName}: ${c.from}× to ${c.to}×`} by {c.by},{' '}
                  {new Date(c.at).toLocaleTimeString('en-IN', { timeStyle: 'short' })}: {c.reason}
                </li>
              ))}
            </ul>
          ) : null}

          {/* This page is for managers only, so served dishes can be corrected too. */}
          {order.cancelled ? null : correcting ? (
            <CorrectOrderPanel
              orderId={order.id}
              lines={order.items}
              canChangeServed
              onDone={onChanged}
              onClose={() => setCorrecting(false)}
            />
          ) : (
            <button
              type="button"
              onClick={() => setCorrecting(true)}
              className="py-1.5 text-[11px] font-semibold text-zinc-400 underline decoration-zinc-600 underline-offset-2 hover:text-zinc-200 cursor-pointer"
            >
              Cancel or correct
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

