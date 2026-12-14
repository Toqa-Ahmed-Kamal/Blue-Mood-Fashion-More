// Order of the products inside each store section, chosen from the admin's "ترتيب المنتجات" (pure, tested).
// Storage: custom-products-store (catalog:order). Applied by site-data's setProductOrder / productsIn.
import { categoryInfo, categoryOrder, closedCategories, findProduct, type CatalogCategory, type ProductOrder } from "./site-data.ts";

export const MAX_ORDER_IDS = 500;
const ID_PATTERN = /^bm-[a-z\d-]{3,60}$/;

const isCategory = (value: unknown): value is CatalogCategory => typeof value === "string" && Object.prototype.hasOwnProperty.call(categoryInfo, value);

/** Sections the owner can order: the store's open sections, in the store's order. */
export const orderableCategories: CatalogCategory[] = categoryOrder.filter((category) => !closedCategories.includes(category));

/** A clean list of IDs: strings in the ID format, each once, at most MAX_ORDER_IDS. */
function cleanIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ORDER_IDS) return null;
  const ids: string[] = [];
  for (const id of raw) {
    if (typeof id !== "string" || !ID_PATTERN.test(id)) return null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Checks one section's order from the admin. The products must exist and belong to that section. */
export function sanitizeOrderInput(raw: unknown): { category: CatalogCategory; ids: string[] } | { error: string } {
  if (typeof raw !== "object" || raw === null) return { error: "بيانات الترتيب ناقصة." };
  const value = raw as Record<string, unknown>;
  if (!isCategory(value.category) || !orderableCategories.includes(value.category)) return { error: "اختاري القسم." };
  const ids = cleanIds(value.ids);
  if (!ids) return { error: "الترتيب فيه منتجات مش مظبوطة." };
  if (ids.some((id) => findProduct(id)?.category !== value.category)) return { error: "في منتج في الترتيب مش من القسم ده. حدّثي الصفحة وجربي تاني." };
  return { category: value.category, ids };
}

/** HGETALL of catalog:order → { category: ids } (bad entries skipped). */
export function parseProductOrder(flat: unknown): ProductOrder {
  const list = Array.isArray(flat) ? flat : [];
  const order: ProductOrder = {};
  for (let index = 0; index + 1 < list.length; index += 2) {
    const category = String(list[index]);
    if (!isCategory(category)) continue;
    try {
      const ids = cleanIds(JSON.parse(String(list[index + 1])));
      if (ids && ids.length > 0) order[category] = ids;
    } catch {
      // Skip a corrupt entry.
    }
  }
  return order;
}
