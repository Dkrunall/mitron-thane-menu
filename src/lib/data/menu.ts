import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import type { MenuAddon, MenuCategory, MenuItem, MenuSection } from '@/types/menu';
import type { BeverageMenu, Database } from '@/types/database';

const ITEM_COLUMNS = `id, category_id, name, description, price, image_url,
         dietary_type, is_alcoholic, is_available, sort_order, allergens,
         menu_item_variants ( * )`;

interface ItemRow {
  id: string;
  category_id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  dietary_type: MenuItem['dietaryType'];
  is_alcoholic: boolean;
  is_available: boolean;
  sort_order: number;
  allergens: string[] | null;
  menu_item_variants: { id: string; label: string; price: number; sort_order: number; is_active?: boolean }[] | null;
}

/** Add-ons by category id and by dish id (menu_addons is a handful of rows). */
interface AddonIndex {
  byCategory: Map<string, MenuAddon[]>;
  byItem: Map<string, MenuAddon[]>;
}

async function loadAddons(supabase: SupabaseClient<Database>): Promise<AddonIndex> {
  const index: AddonIndex = { byCategory: new Map(), byItem: new Map() };
  const { data, error } = await supabase
    .from('menu_addons')
    .select('id, category_id, menu_item_id, label, price, sort_order')
    .order('sort_order', { ascending: true });
  if (error) {
    // A missing add-ons table must not take the whole menu down.
    console.error('Failed to load menu add-ons:', error);
    return index;
  }
  for (const row of data ?? []) {
    const addon = { id: row.id, label: row.label, price: Number(row.price) };
    const [map, key] = row.category_id ? [index.byCategory, row.category_id] : [index.byItem, row.menu_item_id];
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(addon);
  }
  return index;
}

function toMenuItem(item: ItemRow, addons: AddonIndex): MenuItem {
  return {
    id: item.id,
    categoryId: item.category_id,
    name: item.name,
    description: item.description,
    price: Number(item.price),
    imageUrl: item.image_url,
    dietaryType: item.dietary_type,
    isAlcoholic: item.is_alcoholic,
    isAvailable: item.is_available,
    sortOrder: item.sort_order,
    allergens: item.allergens ?? [],
    addons: [...(addons.byCategory.get(item.category_id) ?? []), ...(addons.byItem.get(item.id) ?? [])],
    variants: (item.menu_item_variants ?? [])
      // Switched off by a manager (kept only for order history).
      .filter((v) => v.is_active !== false)
      .map((v) => ({ id: v.id, label: v.label, price: Number(v.price), sortOrder: v.sort_order }))
      .sort((a, b) => a.sortOrder - b.sortOrder),
  };
}

/**
 * Fetches the full public menu (categories -> items -> variants), grouped
 * by section, in display order. Used by the customer-facing /order route.
 * RLS allows anon to read all of categories/menu_items/menu_item_variants,
 * including unavailable items — the UI is responsible for greying those out
 * rather than hiding them (see 0002_rls.sql).
 *
 * Returns both beverage menus; the customer view narrows it with
 * filterSectionsForBeverageMenu (lib/data/beverageMenu.ts).
 */
export async function getMenuSections(): Promise<MenuSection[]> {
  const supabase = await createClient();

  const [{ data, error }, addons] = await Promise.all([
    supabase
      .from('categories')
      .select(`id, name, section, sort_order, image_url, beverage_menu, is_active, menu_items ( ${ITEM_COLUMNS} )`)
      .order('sort_order', { ascending: true })
      .order('sort_order', { ascending: true, referencedTable: 'menu_items' }),
    loadAddons(supabase),
  ]);

  if (error) throw error;

  const categories: MenuCategory[] = (data ?? []).map((cat) => ({
    id: cat.id,
    name: cat.name,
    section: cat.section,
    sortOrder: cat.sort_order,
    imageUrl: cat.image_url,
    beverageMenu: cat.beverage_menu,
    isActive: cat.is_active,
    items: ((cat.menu_items ?? []) as unknown as ItemRow[])
      .map((item) => toMenuItem(item, addons))
      .sort((a, b) => a.sortOrder - b.sortOrder),
  }));

  const sectionOrder: string[] = [];
  const bySection = new Map<string, MenuCategory[]>();
  for (const cat of categories) {
    if (!bySection.has(cat.section)) {
      bySection.set(cat.section, []);
      sectionOrder.push(cat.section);
    }
    bySection.get(cat.section)!.push(cat);
  }

  return sectionOrder.map((section) => ({ section, categories: bySection.get(section)! }));
}

/** Single category with its items/variants — used by the admin menu editor. */
export async function getCategoryById(categoryId: string): Promise<MenuCategory | null> {
  const supabase = await createClient();

  const [{ data: cat, error }, addons] = await Promise.all([
    supabase
      .from('categories')
      .select(`id, name, section, sort_order, image_url, beverage_menu, is_active, menu_items ( ${ITEM_COLUMNS} )`)
      .eq('id', categoryId)
      .maybeSingle(),
    loadAddons(supabase),
  ]);

  if (error) throw error;
  if (!cat) return null;

  return {
    id: cat.id,
    name: cat.name,
    section: cat.section,
    sortOrder: cat.sort_order,
    imageUrl: cat.image_url,
    beverageMenu: cat.beverage_menu,
    isActive: cat.is_active,
    items: ((cat.menu_items ?? []) as unknown as ItemRow[])
      .map((item) => toMenuItem(item, addons))
      .sort((a, b) => a.sortOrder - b.sortOrder),
  };
}

/** Single menu item with variants and its parent category — used by the customer item detail screen. */
export async function getMenuItemById(
  itemId: string
): Promise<{ item: MenuItem; categoryName: string; sectionName: string; beverageMenu: BeverageMenu | null; categoryActive: boolean } | null> {
  const supabase = await createClient();

  const [{ data, error }, addons] = await Promise.all([
    supabase
      .from('menu_items')
      .select(`${ITEM_COLUMNS}, categories ( name, section, beverage_menu, is_active )`)
      .eq('id', itemId)
      .maybeSingle(),
    loadAddons(supabase),
  ]);

  if (error) throw error;
  if (!data) return null;
  const category = (data as unknown as { categories: { name: string; section: string; beverage_menu: BeverageMenu | null; is_active: boolean } | null }).categories;

  return {
    item: toMenuItem(data as unknown as ItemRow, addons),
    categoryName: category?.name ?? 'Menu',
    sectionName: category?.section ?? '',
    beverageMenu: category?.beverage_menu ?? null,
    categoryActive: category?.is_active ?? true,
  };
}
