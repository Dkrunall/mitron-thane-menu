/** "Chicken, Seafood" from an order line's add-ons (order_items.addons). */
export function addonLabels(addons: unknown): string {
  return Array.isArray(addons)
    ? addons
        .map((a) => (a && typeof a === 'object' && 'label' in a ? String((a as { label: unknown }).label) : ''))
        .filter(Boolean)
        .join(', ')
    : '';
}
