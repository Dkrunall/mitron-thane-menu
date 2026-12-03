'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import type { MenuItem } from '@/types/menu';
import { useCart } from '@/lib/cart/CartContext';
import { usePricesVisible } from '@/lib/prices/PricesContext';
import { formatPrice } from '@/lib/format';
import { FssaiDietaryIcon } from './DietaryBadge';
import { isValidImageSrc } from '@/lib/imageUrl';
import { CheckIcon, WarningIcon } from '@/components/icons';
import { ItemTypeIcon } from '@/lib/itemIcon';

export function ItemDetailView({
  item,
  categoryName,
  sectionName,
  tableNumber,
}: {
  item: MenuItem;
  categoryName: string;
  sectionName: string;
  tableNumber: string;
}) {
  const router = useRouter();
  const { addLine } = useCart();
  // One quantity per serving size (e.g. 2 Glass + 1 Bottle), or a single
  // one keyed '' for items without sizes. Everything starts at 0.
  const options: { key: string; variantId: string | null; label: string | null; price: number }[] =
    item.variants.length > 0
      ? item.variants.map((v) => ({ key: v.id, variantId: v.id, label: v.label, price: v.price }))
      : [{ key: '', variantId: null, label: null, price: item.price }];
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  // Add-ons (e.g. + Chicken) apply to every portion added in this go.
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const chosenAddons = item.addons.filter((a) => addonIds.includes(a.id));
  const addonsPrice = chosenAddons.reduce((n, a) => n + a.price, 0);
  const toggleAddon = (id: string) =>
    setAddonIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const showPrices = usePricesVisible();
  const [notes, setNotes] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const qty = (key: string) => quantities[key] ?? 0;
  const setQty = (key: string, next: number) =>
    setQuantities((prev) => ({ ...prev, [key]: Math.max(0, Math.min(50, next)) }));
  const chosen = options.filter((o) => qty(o.key) > 0);
  const totalQuantity = chosen.reduce((n, o) => n + qty(o.key), 0);
  const totalPrice = chosen.reduce((n, o) => n + (o.price + addonsPrice) * qty(o.key), 0);

  async function handleAddToCart() {
    if (isAdding || !item.isAvailable || totalQuantity === 0) return;
    setIsAdding(true);
    setError(null);

    // One cart line per serving size chosen.
    let ok = true;
    for (const option of chosen) {
      ok = await addLine({
        menuItemId: item.id,
        menuItemName: item.name,
        categoryName,
        variantId: option.variantId,
        variantLabel: option.label,
        unitPrice: option.price + addonsPrice,
        quantity: qty(option.key),
        notes,
        imageUrl: item.imageUrl,
        addonIds: chosenAddons.map((a) => a.id),
        addonLabels: chosenAddons.map((a) => a.label).join(', '),
      });
      if (!ok) break;
      // Added: don't add this size again if the guest retries after an error.
      setQty(option.key, 0);
    }

    setIsAdding(false);
    if (ok) {
      setJustAdded(true);
      setTimeout(() => {
        // Back to wherever the customer came from (a subcategory's item
        // list, or a search result) rather than always resetting to the
        // top-level category grid, which discarded their place in the menu.
        router.back();
      }, 700);
    } else {
      setError('Could not connect to cart. Please check connection and try again.');
    }
  }

  return (
    <div className="flex flex-col min-h-screen px-4 pt-3 pb-8 space-y-5">
      {/* Top Header: Back button. (A "favorite" heart toggle used to sit
          here — removed: it was local-only UI state with no backend table
          to save to, so it silently reset on every visit.) */}
      <div className="flex items-center">
        <Link
          href={`/order?table=${tableNumber}`}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#18181c] border border-white/10 text-zinc-300 hover:text-white active:scale-95 transition-all shadow-sm"
          aria-label="Back to menu"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </Link>
      </div>

      {/* Hero Circular Graphic matching the reference design */}
      <div className="relative flex items-center justify-center py-4 select-none">
        {/* Outer Orbit Rings */}
        <div className="relative flex items-center justify-center h-52 w-52 rounded-full border border-white/[0.06] bg-transparent">
          <div className="flex items-center justify-center h-40 w-40 rounded-full border border-white/[0.09] bg-transparent">
            {/* Center Dish / Glowing Orb */}
            {isValidImageSrc(item.imageUrl) ? (
              <div className="relative h-28 w-28 rounded-full overflow-hidden border-2 border-white/20 shadow-[0_8px_32px_rgba(0,0,0,0.8)]">
                <Image
                  src={item.imageUrl}
                  alt={item.name}
                  fill
                  sizes="120px"
                  className="object-cover"
                />
              </div>
            ) : (
              <div className="relative flex items-center justify-center h-28 w-28 rounded-full bg-[linear-gradient(135deg,#ff5722_0%,#e91e63_100%)] shadow-[0_10px_36px_rgba(255,87,34,0.45)]">
                <ItemTypeIcon sectionName={sectionName} categoryName={categoryName} className="h-14 w-14 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.35)]" aria-hidden="true" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Item Title + Dietary Badge */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h1 className="display text-2xl sm:text-3xl text-white font-normal uppercase tracking-wide leading-tight">
            {item.name}
          </h1>
          <div className="flex items-center gap-1.5 shrink-0">
            {item.dietaryType ? <FssaiDietaryIcon type={item.dietaryType} /> : null}
          </div>
        </div>

        {/* Description */}
        {item.description ? (
          <p className="text-xs sm:text-sm text-zinc-400 font-normal leading-relaxed">
            {item.description}
          </p>
        ) : null}

        {item.allergens.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Contains</span>
            {item.allergens.map((a) => (
              <span key={a} className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
                {a}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Quantity: one stepper per serving size (or one for the item) */}
      <div className="space-y-2.5 pt-1">
        <p className="text-[11px] font-bold tracking-widest text-[#857d74] uppercase">
          {item.variants.length > 0 ? 'Choose size & quantity' : 'Quantity'}
        </p>
        <div className="space-y-2.5">
          {options.map((option) => {
            const count = qty(option.key);
            return (
              <div
                key={option.key}
                className={`flex items-center justify-between gap-3 rounded-2xl border p-3 transition-all ${
                  count > 0 ? 'border-[#ff6830]/60 bg-[#ff6830]/10' : 'border-white/[0.08] bg-[#121215]'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-extrabold text-zinc-100">{option.label ?? item.name}</p>
                  {showPrices ? <p className="text-xs font-black text-zinc-400">{option.price === 0 ? 'Free' : formatPrice(option.price)}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setQty(option.key, count - 1)}
                    disabled={count === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1c1d22] text-zinc-300 hover:bg-white/10 active:scale-90 text-base font-bold transition-all cursor-pointer disabled:opacity-40"
                    aria-label={`Fewer ${option.label ?? ''}`.trim()}
                  >
                    −
                  </button>
                  <span className="w-6 text-center text-base font-bold text-white">{count}</span>
                  <button
                    type="button"
                    onClick={() => setQty(option.key, count + 1)}
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ff6830] text-black active:scale-90 text-base font-bold shadow-[0_2px_10px_rgba(255,104,48,0.4)] transition-all cursor-pointer"
                    aria-label={`More ${option.label ?? ''}`.trim()}
                  >
                    +
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Add-ons from the printed menu (e.g. + Chicken / + Seafood) */}
      {item.addons.length > 0 ? (
        <div className="space-y-2.5 pt-1">
          <p className="text-[11px] font-bold tracking-widest text-[#857d74] uppercase">Add-ons</p>
          <div className="flex flex-wrap gap-2">
            {item.addons.map((addon) => {
              const on = addonIds.includes(addon.id);
              return (
                <button
                  key={addon.id}
                  type="button"
                  onClick={() => toggleAddon(addon.id)}
                  aria-pressed={on}
                  className={`rounded-xl border px-3.5 py-2 text-xs font-bold transition-all active:scale-95 ${
                    on ? 'border-[#ff6830]/70 bg-[#ff6830]/15 text-[#ff8a3d]' : 'border-white/10 bg-[#121215] text-zinc-300'
                  }`}
                >
                  {on ? '✓ ' : '+ '}
                  {addon.label}
                  {showPrices ? <span className="ml-1 font-semibold text-zinc-400">{formatPrice(addon.price)}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Special Instructions (Optional) */}
      <div className="space-y-1.5 pt-1">
        <p className="text-[11px] font-bold tracking-widest text-[#857d74] uppercase">
          Special Instructions
        </p>
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder='E.g. "Less spicy", "No onion"...'
          className="w-full rounded-2xl border border-white/[0.08] bg-[#121215] px-4 py-3 text-xs sm:text-sm text-zinc-200 placeholder-zinc-500 outline-none focus:border-[#ff6830]/50 shadow-inner"
        />
      </div>

      {error ? (
        <p className="flex items-center gap-1.5 text-xs font-bold text-rose-400">
          <WarningIcon className="h-4 w-4 shrink-0" />
          {error}
        </p>
      ) : null}

      {/* Primary Bottom Action Button matching reference design */}
      <div className="pt-2">
        <button
          type="button"
          disabled={isAdding || !item.isAvailable || totalQuantity === 0}
          onClick={handleAddToCart}
          className="w-full rounded-2xl bg-[linear-gradient(90deg,#ff6830_0%,#ef3b50_55%,#db2777_100%)] py-4 px-6 text-black font-extrabold flex items-center justify-between shadow-[0_12px_36px_rgba(239,59,80,0.45)] transition-all hover:brightness-105 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
        >
          <span className="text-base tracking-wide flex items-center gap-2">
            {justAdded ? (
              <>
                <CheckIcon className="h-5 w-5" />
                <span>Added to cart!</span>
              </>
            ) : isAdding ? (
              <span>Adding to cart…</span>
            ) : (
              <span>{totalQuantity === 0 ? 'Choose quantity' : `Add ${totalQuantity} to cart`}</span>
            )}
          </span>
          {showPrices && totalQuantity > 0 ? (
            <span className="text-base font-black">
              {formatPrice(totalPrice)}
            </span>
          ) : null}
        </button>
      </div>
    </div>
  );
}
