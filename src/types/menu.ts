import type { BeverageMenu, DietaryType } from './database';

export interface MenuItemVariant {
  id: string;
  label: string;
  price: number;
  sortOrder: number;
}

/** An extra a guest can add to a dish (e.g. + Chicken 50), from menu_addons. */
export interface MenuAddon {
  id: string;
  label: string;
  price: number;
}

export interface MenuItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  dietaryType: DietaryType | null;
  isAlcoholic: boolean;
  isAvailable: boolean;
  sortOrder: number;
  variants: MenuItemVariant[];
  /** Allergen icons from the printed menu (Gluten, Dairy, Nuts, ...). */
  allergens: string[];
  /** Extras offered on this dish: its category's add-ons plus its own. */
  addons: MenuAddon[];
}

export interface MenuCategory {
  id: string;
  name: string;
  section: string;
  sortOrder: number;
  /** Representative photo for this subcategory (Whiskey, Cold Mezze, ...),
   *  distinct from any individual dish/drink's own image. */
  imageUrl: string | null;
  /** 'all_day' / 'party' for drinks categories (only the active one is shown
   *  to customers); null for Food, which is always shown. */
  beverageMenu: BeverageMenu | null;
  /** Off = switched off by a manager for now: hidden from guests. */
  isActive: boolean;
  items: MenuItem[];
}

/** Categories grouped under their section header, in display order. */
export interface MenuSection {
  section: string;
  categories: MenuCategory[];
}
