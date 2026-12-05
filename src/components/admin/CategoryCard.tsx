'use client';

import { throwIfActionError } from '@/lib/actions/errors';
import Image from 'next/image';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { deleteCategory, setCategoryActive } from '@/lib/actions/menu';
import { isValidImageSrc } from '@/lib/imageUrl';
import { PlateIcon } from '@/components/icons';

export function CategoryCard({
  categoryId,
  name,
  itemCount,
  imageUrl,
  isActive,
}: {
  categoryId: string;
  name: string;
  itemCount: number;
  imageUrl: string | null;
  isActive: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [active, setActive] = useState(isActive);
  const [isSwitching, startSwitch] = useTransition();

  function handleToggle() {
    const next = !active;
    setActive(next);
    startSwitch(async () => {
      try {
        throwIfActionError(await setCategoryActive(categoryId, next));
      } catch (err) {
        setActive(!next);
        window.alert(err instanceof Error && err.message ? err.message : 'Failed to switch this category.');
      }
    });
  }

  function handleDelete(e: React.MouseEvent) {
    e.preventDefault();
    if (!window.confirm(`Delete "${name}" and all ${itemCount} item(s) in it? This can't be undone.`)) return;
    startTransition(async () => {
      try {
        throwIfActionError(await deleteCategory(categoryId));
      } catch (err) {
        window.alert(err instanceof Error && err.message ? err.message : 'Failed to delete category.');
      }
    });
  }

  return (
    <div
      className={`group relative rounded-2xl border bg-[#121215] p-3.5 sm:p-4 shadow-lg transition-all duration-200 hover:border-[#ff6830]/40 hover:bg-[#15151a] ${
        active ? 'border-white/10' : 'border-rose-500/30'
      }`}
    >
      <Link href={`/admin/menu/${categoryId}`} className="flex items-center gap-3">
        {isValidImageSrc(imageUrl) ? (
          <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-white/10 shadow-sm">
            <Image src={imageUrl} alt={name} fill sizes="48px" className="object-cover" />
          </div>
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/5 bg-zinc-900/80">
            <PlateIcon className="h-5 w-5 text-zinc-500" />
          </div>
        )}
        <div className={`min-w-0 flex-1 ${active ? '' : 'opacity-50'}`}>
          <p className="truncate font-bold text-zinc-100 group-hover:text-[#ff8a3d] transition-colors text-sm sm:text-base">{name}</p>
          <p className="text-xs text-zinc-400 font-medium mt-0.5">
            {itemCount} {itemCount === 1 ? 'item' : 'items'}
          </p>
        </div>
      </Link>
      <button
        type="button"
        role="switch"
        aria-checked={active}
        aria-label={`${name}: ${active ? 'on' : 'off'} for guests`}
        onClick={handleToggle}
        disabled={isSwitching}
        className="mt-3 flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/40 px-3 py-2 transition-all hover:border-white/20 active:scale-[0.98] disabled:opacity-60 cursor-pointer"
      >
        <span className={`text-xs font-bold ${active ? 'text-emerald-400' : 'text-rose-400'}`}>
          {active ? 'On — guests can order' : 'Off — hidden from guests'}
        </span>
        <span
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-300 ${
            active ? 'bg-emerald-500' : 'bg-zinc-700'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 rounded-full bg-white shadow-md transition-transform duration-300 ${
              active ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </span>
      </button>
      <button
        type="button"
        onClick={handleDelete}
        disabled={isPending}
        className="absolute top-3 right-3 hidden text-xs font-bold text-rose-400 group-hover:block [@media(hover:none)]:block disabled:opacity-60 hover:text-rose-300 transition-colors cursor-pointer rounded-lg border border-rose-500/30 bg-rose-950/40 px-2 py-0.5"
      >
        Delete
      </button>
    </div>
  );
}
