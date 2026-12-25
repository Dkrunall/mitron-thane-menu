import { createGuestClient, isUuid } from '@/lib/supabase/guest';
import type { OrderStatus } from '@/types/database';
import { addonLabels } from '@/lib/orderAddons';

export interface OrderItemView {
  id: string;
  menuItemName: string;
  variantLabel: string | null;
  quantity: number;
  notes: string | null;
  priceAtOrder: number;
  /** "Chicken, Seafood" — add-ons on this line (price already in priceAtOrder). */
  addons: string;
  /** Taken off the order by staff. */
  cancelled: boolean;
}

export interface OrderView {
  id: string;
  tableNumber: string;
  status: OrderStatus;
  createdAt: string;
  servedAt: string | null;
  cancelled: boolean;
  items: OrderItemView[];
}

/** Used by the customer status screen — looked up by order id + table number together
 *  so a stray/guessed order id for the wrong table doesn't resolve. */
export async function getOrderForTable(orderId: string, tableNumber: string): Promise<OrderView | null> {
  if (!isUuid(orderId)) return null;
  const supabase = createGuestClient({ order: orderId });

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, status, created_at, served_at, cancelled_at, tables!inner(table_number)')
    .eq('id', orderId)
    .eq('tables.table_number', tableNumber)
    .maybeSingle();
  if (orderError) throw orderError;
  if (!order) return null;

  const { data: items, error: itemsError } = await supabase
    .from('order_items')
    .select('id, quantity, notes, price_at_order, addons, cancelled_at, menu_items(name), menu_item_variants(label)')
    .eq('order_id', orderId);
  if (itemsError) throw itemsError;

  return {
    id: order.id,
    tableNumber: order.tables.table_number,
    status: order.status,
    createdAt: order.created_at,
    servedAt: order.served_at,
    cancelled: order.cancelled_at !== null,
    items: (items ?? []).map((i) => ({
      id: i.id,
      menuItemName: i.menu_items?.name ?? 'Item',
      variantLabel: i.menu_item_variants?.label ?? null,
      quantity: i.quantity,
      notes: i.notes,
      priceAtOrder: Number(i.price_at_order),
      addons: addonLabels(i.addons),
      cancelled: i.cancelled_at !== null,
    })),
  };
}
