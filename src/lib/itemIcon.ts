import { createElement, type ComponentType, type SVGProps } from 'react';
import {
  BeerMugIcon,
  BoltIcon,
  BottleIcon,
  CakeSliceIcon,
  CocktailIcon,
  CoffeeCupIcon,
  ConciergeBellIcon,
  CupStrawIcon,
  DinnerPlateIcon,
  MocktailIcon,
  ShotGlassIcon,
  TumblerIcon,
  WineGlassIcon,
} from '@/components/icons';

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

// Checked in order against the category name (lower-cased); first match wins.
// "Long Island Iced Tea" comes before the tea/coffee rule on purpose.
const BY_CATEGORY: [RegExp, Icon][] = [
  [/long island|cocktail/, CocktailIcon],
  [/mocktail/, MocktailIcon],
  [/beer/, BeerMugIcon],
  [/breezer/, BottleIcon],
  [/wine|champagne|sparkling/, WineGlassIcon],
  [/shot/, ShotGlassIcon],
  [/malt|scotch|whisk|bourbon|cognac|brandy|rum|tequila|vodka|gin|liqueur|aperitif/, TumblerIcon],
  [/energy/, BoltIcon],
  [/coffee|tea|barista/, CoffeeCupIcon],
  [/soft|juice|beverage|soda/, CupStrawIcon],
  [/dessert/, CakeSliceIcon],
];

const BY_SECTION: Record<string, Icon> = {
  Food: DinnerPlateIcon,
  Bar: BottleIcon,
  Beverages: CupStrawIcon,
  Barista: CoffeeCupIcon,
  Desserts: CakeSliceIcon,
  Extras: ConciergeBellIcon,
};

/** Line icon shown on the product page when an item has no photo. */
function itemIconFor(sectionName: string, categoryName: string): Icon {
  if (sectionName === 'Extras') return ConciergeBellIcon;
  const name = categoryName.toLowerCase();
  for (const [pattern, icon] of BY_CATEGORY) {
    if (pattern.test(name)) return icon;
  }
  return BY_SECTION[sectionName] ?? DinnerPlateIcon;
}

export function ItemTypeIcon({
  sectionName,
  categoryName,
  ...props
}: SVGProps<SVGSVGElement> & { sectionName: string; categoryName: string }) {
  return createElement(itemIconFor(sectionName, categoryName), props);
}
