'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { ActionError, toActionResult, type ActionResult } from '@/lib/actions/errors';
import { requireManager } from '@/lib/actions/requireManager';
import type { BeverageMenu, DietaryType } from '@/types/database';
import { KNOWN_ALLERGENS } from '@/lib/allergens';

const GENERIC_FAILURE_MESSAGE = 'Something went wrong saving your changes. Please try again.';

// Postgres SQLSTATE for a foreign-key violation, e.g. deleting a category/
// item/variant that order_items still references (order_items has no ON
// DELETE clause on purpose — see 0001_schema.sql — so order history never
// silently loses its line items).
const FOREIGN_KEY_VIOLATION = '23503';

function isForeignKeyViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === FOREIGN_KEY_VIOLATION;
}

function withSafeErrors(fn: () => Promise<unknown>): Promise<ActionResult> {
  return toActionResult(
    async () => {
      await requireManager();
      await fn();
    },
    GENERIC_FAILURE_MESSAGE,
    'menu action'
  );
}

// ── Categories ───────────────────────────────────────────────────────────

export interface CategoryInput {
  name: string;
  section: string;
  sortOrder: number;
  imageUrl: string;
  /** null = always shown (Food); otherwise only while that beverage menu is live. */
  beverageMenu: BeverageMenu | null;
}

function validBeverageMenu(value: BeverageMenu | null): BeverageMenu | null {
  if (value === null || value === 'all_day' || value === 'party') return value;
  throw new ActionError('Choose which menu this category belongs to.');
}

export async function createCategory(input: CategoryInput): Promise<ActionResult> {
  return withSafeErrors(async () => {
    if (!input.name.trim() || !input.section.trim()) throw new ActionError('Name and section are required.');
    const supabase = await createClient();
    const { error } = await supabase.from('categories').insert({
      name: input.name.trim(),
      section: input.section.trim(),
      sort_order: input.sortOrder,
      image_url: input.imageUrl.trim() || null,
      beverage_menu: validBeverageMenu(input.beverageMenu),
    });
    if (error) throw error;
    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

export async function updateCategory(id: string, input: CategoryInput): Promise<ActionResult> {
  return withSafeErrors(async () => {
    if (!input.name.trim() || !input.section.trim()) throw new ActionError('Name and section are required.');
    const supabase = await createClient();
    const { error } = await supabase
      .from('categories')
      .update({
        name: input.name.trim(),
        section: input.section.trim(),
        sort_order: input.sortOrder,
        image_url: input.imageUrl.trim() || null,
        beverage_menu: validBeverageMenu(input.beverageMenu),
      })
      .eq('id', id);
    if (error) throw error;
    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

export async function deleteCategory(id: string): Promise<ActionResult> {
  return withSafeErrors(async () => {
    const supabase = await createClient();
    // Cascades to menu_items -> menu_item_variants (on delete cascade) —
    // but only as far as order_items lets it: any item in this category
    // that's ever been ordered blocks the whole delete (FK RESTRICT).
    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) {
      if (isForeignKeyViolation(error)) {
        throw new ActionError(
          "Can't delete this category — one or more of its items have already been ordered, and order history needs to keep referencing them. Mark those items \"Sold Out\" instead, or delete only the items that were never ordered."
        );
      }
      throw error;
    }
    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

/** The admin switch: Party beverage menu on (All Day drinks hidden) or off. */
export async function setPartyMenuEnabled(enabled: boolean): Promise<ActionResult> {
  return withSafeErrors(async () => {
    if (typeof enabled !== 'boolean') throw new ActionError('Invalid setting.');
    const supabase = await createClient();
    const { error } = await supabase
      .from('app_settings')
      .update({ party_menu_enabled: enabled, updated_at: new Date().toISOString() })
      .eq('id', true);
    if (error) throw error;
    revalidatePath('/admin/menu');
    revalidatePath('/order', 'layout');
  });
}

/** The admin switch: show prices on customer screens or hide them. Prices
 *  stay in the menu and on every order either way. */
export async function setShowPrices(show: boolean): Promise<ActionResult> {
  return withSafeErrors(async () => {
    if (typeof show !== 'boolean') throw new ActionError('Invalid setting.');
    const supabase = await createClient();
    const { error } = await supabase
      .from('app_settings')
      .update({ show_prices: show, updated_at: new Date().toISOString() })
      .eq('id', true);
    if (error) {
      // Column missing: 0020_show_prices.sql hasn't been run yet.
      if (error.code === '42703' || error.code === 'PGRST204') {
        throw new ActionError('Run 0020_show_prices.sql in Supabase first, then try again.');
      }
      throw error;
    }
    revalidatePath('/admin/menu');
    revalidatePath('/order', 'layout');
  });
}

// ── Menu items ───────────────────────────────────────────────────────────

export interface MenuItemVariantInput {
  label: string;
  price: number;
}

export interface MenuItemInput {
  categoryId: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  dietaryType: DietaryType | null;
  isAlcoholic: boolean;
  isAvailable: boolean;
  sortOrder: number;
  variants: MenuItemVariantInput[];
  /** Allergen icons (see lib/allergens.ts); omitted = leave as is. */
  allergens?: string[];
}

function validAllergens(list: string[] | undefined): string[] | undefined {
  if (list === undefined) return undefined;
  return (KNOWN_ALLERGENS as readonly string[]).filter((a) => list.includes(a));
}

function validateMenuItemInput(input: MenuItemInput) {
  if (!input.name.trim()) throw new ActionError('Item name is required.');
  if (!Number.isFinite(input.price) || input.price < 0) throw new ActionError('Price must be a non-negative number.');
  for (const v of input.variants) {
    if (!v.label.trim()) throw new ActionError('Every variant needs a label.');
    if (!Number.isFinite(v.price) || v.price < 0) throw new ActionError('Every variant needs a valid price.');
  }
}

export async function createMenuItem(input: MenuItemInput): Promise<ActionResult> {
  return withSafeErrors(async () => {
    validateMenuItemInput(input);
    const supabase = await createClient();

    const { data: item, error } = await supabase
      .from('menu_items')
      .insert({
        category_id: input.categoryId,
        name: input.name.trim(),
        description: input.description.trim() || null,
        price: input.price,
        image_url: input.imageUrl.trim() || null,
        dietary_type: input.dietaryType,
        is_alcoholic: input.isAlcoholic,
        ...(validAllergens(input.allergens) !== undefined ? { allergens: validAllergens(input.allergens) } : {}),
        is_available: input.isAvailable,
        sort_order: input.sortOrder,
      })
      .select('id')
      .single();
    if (error) throw error;

    if (input.variants.length > 0) {
      const { error: variantsError } = await supabase.from('menu_item_variants').insert(
        input.variants.map((v, i) => ({
          menu_item_id: item.id,
          label: v.label.trim(),
          price: v.price,
          sort_order: i,
        }))
      );
      if (variantsError) throw variantsError;
    }

    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

export async function updateMenuItem(id: string, input: MenuItemInput): Promise<ActionResult> {
  return withSafeErrors(async () => {
    validateMenuItemInput(input);
    const supabase = await createClient();

    const { error } = await supabase
      .from('menu_items')
      .update({
        category_id: input.categoryId,
        name: input.name.trim(),
        description: input.description.trim() || null,
        price: input.price,
        image_url: input.imageUrl.trim() || null,
        dietary_type: input.dietaryType,
        is_alcoholic: input.isAlcoholic,
        ...(validAllergens(input.allergens) !== undefined ? { allergens: validAllergens(input.allergens) } : {}),
        is_available: input.isAvailable,
        sort_order: input.sortOrder,
      })
      .eq('id', id);
    if (error) throw error;

    // Replace-all is simplest and safe here: variants have no independent
    // identity customers reference elsewhere (order_items snapshots the
    // price at order time) — *except* order_items.variant_id itself, which
    // still points at the row (FK RESTRICT, no ON DELETE clause), so a
    // variant that's ever been ordered can't be deleted this way.
    const { error: deleteError } = await supabase.from('menu_item_variants').delete().eq('menu_item_id', id);
    if (deleteError) {
      if (isForeignKeyViolation(deleteError)) {
        throw new ActionError(
          "Can't update this item's serving sizes — one of the existing ones has already been ordered, and order history needs to keep referencing it. Mark this item \"Sold Out\" and add a replacement item instead."
        );
      }
      throw deleteError;
    }

    if (input.variants.length > 0) {
      const { error: insertError } = await supabase.from('menu_item_variants').insert(
        input.variants.map((v, i) => ({
          menu_item_id: id,
          label: v.label.trim(),
          price: v.price,
          sort_order: i,
        }))
      );
      if (insertError) throw insertError;
    }

    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

export async function deleteMenuItem(id: string): Promise<ActionResult> {
  return withSafeErrors(async () => {
    const supabase = await createClient();
    const { error } = await supabase.from('menu_items').delete().eq('id', id);
    if (error) {
      if (isForeignKeyViolation(error)) {
        throw new ActionError('This item has already been ordered, so it can\'t be deleted — order history needs to keep referencing it. Mark it "Sold Out" instead to take it off the menu.');
      }
      throw error;
    }
    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

/** Switch a whole subcategory on or off for guests (nothing is deleted). */
export async function setCategoryActive(id: string, isActive: boolean): Promise<ActionResult> {
  return withSafeErrors(async () => {
    const supabase = await createClient();
    const { error } = await supabase.from('categories').update({ is_active: isActive }).eq('id', id);
    if (error) throw error;
    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}

export async function setMenuItemAvailability(id: string, isAvailable: boolean): Promise<ActionResult> {
  return withSafeErrors(async () => {
    const supabase = await createClient();
    const { error } = await supabase.from('menu_items').update({ is_available: isAvailable }).eq('id', id);
    if (error) throw error;
    revalidatePath('/admin/menu');
    revalidatePath('/order');
  });
}
