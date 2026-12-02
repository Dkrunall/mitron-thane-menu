'use client';

import { useRouter } from 'next/navigation';
import type { MenuItem } from '@/types/menu';
import { FssaiDietaryIcon } from './DietaryBadge';

/**
 * A menu list card. The whole card opens the item's own page, where the
 * guest picks the size, quantity and notes and adds it to the cart — the
 * card itself shows no price or add button, so there is one clear way to
 * order.
 */
export function MenuItemRow({
  item,
  tableNumber,
}: {
  item: MenuItem;
  tableNumber: string;
}) {
  const router = useRouter();
  const itemHref = `/order/item/${item.id}?table=${tableNumber}`;

  // Warm the route (loading skeleton + data) as soon as the finger touches
  // down, so the tap itself navigates instantly.
  function prefetchItem() {
    if (item.isAvailable) router.prefetch(itemHref);
  }

  function openItem() {
    if (!item.isAvailable) return;
    router.push(itemHref);
  }

  return (
    <button
      type="button"
      onClick={openItem}
      onPointerDown={prefetchItem}
      onMouseEnter={prefetchItem}
      disabled={!item.isAvailable}
      aria-label={item.isAvailable ? `${item.name} — view and order` : `${item.name} — sold out`}
      className={`w-full overflow-hidden rounded-2xl border border-white/[0.07] bg-[#121215] hover:border-white/15 hover:bg-[#15151a] active:scale-[0.99] p-3.5 sm:p-4 text-left transition-all duration-200 cursor-pointer select-none shadow-sm ${
        !item.isAvailable ? 'opacity-40 cursor-default' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-3.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="inline-flex items-center gap-2">
            {item.dietaryType ? <FssaiDietaryIcon type={item.dietaryType} /> : null}
            <p className="font-bold text-zinc-100 text-[15px] sm:text-base leading-snug tracking-tight">{item.name}</p>
          </div>

          {item.description ? (
            <p className="line-clamp-2 text-xs sm:text-[13px] text-zinc-400 leading-relaxed font-normal">{item.description}</p>
          ) : null}

          {item.allergens.length > 0 ? (
            <p className="text-[11px] text-zinc-500 pt-0.5">Contains: {item.allergens.join(', ')}</p>
          ) : null}

          {!item.isAvailable ? <p className="text-xs font-bold text-zinc-400 pt-0.5">Sold out</p> : null}
        </div>

        {item.isAvailable ? (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#18181c] text-[#ff8a3d]" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </span>
        ) : null}
      </div>
    </button>
  );
}
