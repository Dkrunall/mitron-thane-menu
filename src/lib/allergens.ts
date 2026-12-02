/**
 * The allergen icons printed in the outlet's food menu book, in its legend
 * order. Stored per dish in menu_items.allergens (0021_food_menu_pdf.sql).
 * The legend's Jain and Vegan icons aren't used on any dish, so they're
 * not offered as filters.
 */
export const KNOWN_ALLERGENS = ['Gluten', 'Nuts', 'Shellfish', 'Mushroom', 'Dairy', 'Soya', 'Fish', 'Sesame', 'Egg'] as const;
