'use client';

import Image from 'next/image';
import type { MenuSection } from '@/types/menu';
import {
  BottleIcon,
  CakeSliceIcon,
  CocktailIcon,
  CoffeeCupIcon,
  ConciergeBellIcon,
  CupStrawIcon,
  ForkKnifeIcon,
  MocktailIcon,
  PlateIcon,
} from '@/components/icons';
import { isValidImageSrc } from '@/lib/imageUrl';
import type { ComponentType, SVGProps } from 'react';

const SECTION_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  Food: ForkKnifeIcon,
  Bar: BottleIcon,
  'Signature Cocktails': CocktailIcon,
  'Signature Mocktails': MocktailIcon,
  Barista: CoffeeCupIcon,
  Beverages: CupStrawIcon,
  Desserts: CakeSliceIcon,
  Extras: ConciergeBellIcon,
};

const DEFAULT_SECTION_IMAGES: Record<string, string> = {
  Food: '/categories/food.jpg',
  Bar: '/categories/bar.jpg',
  'Signature Cocktails': '/categories/bar.jpg',
  'Signature Mocktails': '/categories/beverages.jpg',
  Barista: '/categories/beverages.jpg',
  Beverages: '/categories/beverages.jpg',
  Desserts: '/categories/food.jpg',
  Extras: '/categories/bar.jpg',
};

/** First available photo within a section, for the card background —
 *  prefers a category's own representative photo over an individual
 *  dish/drink's, and falls back to our curated high-res category imagery. */
function representativeImage(section: MenuSection): string | null {
  for (const cat of section.categories) {
    if (isValidImageSrc(cat.imageUrl)) return cat.imageUrl;
  }
  for (const cat of section.categories) {
    for (const item of cat.items) {
      if (isValidImageSrc(item.imageUrl)) return item.imageUrl;
    }
  }
  return DEFAULT_SECTION_IMAGES[section.section] ?? '/categories/food.jpg';
}

const EXTRAS = 'Extras';

/** The Extras card: full width, glowing, above every other section. */
function ExtrasCard({ section, onSelect }: { section: MenuSection; onSelect: (section: string) => void }) {
  const names = section.categories.flatMap((c) => c.items.map((i) => i.name));
  const preview = names.slice(0, 4).join(', ');
  return (
    <button
      type="button"
      onClick={() => onSelect(section.section)}
      className="col-span-2 relative flex items-center gap-4 overflow-hidden rounded-2xl border-2 border-[#ff6830]/70 bg-[linear-gradient(110deg,rgba(255,104,48,0.22)_0%,rgba(233,30,99,0.14)_55%,rgba(18,18,22,0.9)_100%)] p-4 text-left shadow-[0_0_28px_rgba(255,104,48,0.35)] transition-all active:scale-[0.98] cursor-pointer"
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(135deg,#ff5722_0%,#e91e63_100%)] text-white shadow-[0_6px_20px_rgba(255,87,34,0.45)]">
        <ConciergeBellIcon className="h-7 w-7" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="display text-2xl text-white tracking-wide">Extras</span>
          <span className="rounded-full bg-[#ff6830] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-black">
            Ask anytime
          </span>
        </span>
        <span className="mt-0.5 block truncate text-xs font-semibold text-zinc-300">
          {preview}
          {names.length > 4 ? ' & more' : ''}
        </span>
      </span>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-sm font-bold text-white">→</span>
    </button>
  );
}

function totalItemCount(section: MenuSection): number {
  return section.categories.reduce((n, cat) => n + cat.items.length, 0);
}

/**
 * Horizontal strip of full-bleed photo cards, one per main category —
 * mirrors a restaurant app's "browse by category" hero row: a real dish
 * photo fills the card, with the category name overlaid at the bottom.
 * Tapping one drills into that category's subcategories.
 */
export function MainCategoryCards({
  sections,
  onSelect,
}: {
  sections: MenuSection[];
  onSelect: (section: string) => void;
}) {
  // Extras (ice, plates, cutlery...) always sits first, full width.
  const ordered = [
    ...sections.filter((s) => s.section === EXTRAS),
    ...sections.filter((s) => s.section !== EXTRAS),
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4">
      {ordered.map((section) => {
        if (section.section === EXTRAS) {
          return <ExtrasCard key={section.section} section={section} onSelect={onSelect} />;
        }
        const image = representativeImage(section);
        const itemCount = totalItemCount(section);
        const SectionIcon = SECTION_ICON[section.section] ?? PlateIcon;
        return (
          <button
            key={section.section}
            type="button"
            onClick={() => onSelect(section.section)}
            className="group relative h-48 sm:h-52 w-full overflow-hidden rounded-2xl border border-white/10 bg-[#121216] p-4 text-left shadow-xl transition-all duration-300 hover:border-amber-500/50 hover:shadow-[0_8px_28px_rgba(230,64,26,0.35)] active:scale-[0.98] cursor-pointer flex flex-col justify-between"
          >
            {image ? (
              <Image
                src={image}
                alt={section.section}
                fill
                sizes="240px"
                className="object-cover opacity-75 transition-transform duration-500 group-hover:scale-105 group-hover:opacity-90"
              />
            ) : null}

            {/* Dark vignette + subtle glow overlay */}
            <div className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/40 to-black/20" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#e6401a]/25 via-transparent to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />

            {/* Top icon badge */}
            <div className="relative z-10 flex items-center justify-between">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 border border-white/10 text-amber-400 group-hover:border-amber-500/40 group-hover:bg-amber-500/10 transition-colors shadow-sm">
                <SectionIcon className="h-5 w-5" />
              </span>
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/5 text-zinc-400 group-hover:text-amber-400 group-hover:translate-x-0.5 transition-all text-xs font-bold">
                →
              </span>
            </div>

            {/* Bottom info */}
            <div className="relative z-10 space-y-0.5">
              <h3 className="display text-xl sm:text-2xl text-white tracking-wide group-hover:text-amber-400 transition-colors">
                {section.section}
              </h3>
              <p className="text-xs font-semibold text-zinc-400">
                {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
