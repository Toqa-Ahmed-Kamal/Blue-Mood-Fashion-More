// The order of a store's products on its pages (stores other than Blue Mood; pure, tested). The owner puts them
// in order from the admin; products added after that come first (newest first), then the ordered ones.
import { MAX_PRODUCTS, PRODUCT_ID, type ShopProduct } from "./shop.ts";

/** IDs in the format, each once, at most MAX_PRODUCTS; null when the list itself is wrong. */
export function cleanOrder(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_PRODUCTS) return null;
  const ids: string[] = [];
  for (const id of raw) {
    if (typeof id !== "string" || !PRODUCT_ID.test(id)) return null;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Checks the order sent from the admin: every ID must be one of the store's products. The admin may send only
 * one section's products: the others keep their places around them.
 */
export function sanitizeProductOrder(raw: unknown, products: readonly Pick<ShopProduct, "id">[], current: readonly string[]): { ids: string[] } | { error: string } {
  const value = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).ids : null;
  const ids = cleanOrder(value);
  if (!ids || ids.length === 0) return { error: "الترتيب فيه منتجات مش مظبوطة." };
  const known = new Set(products.map((product) => product.id));
  if (ids.some((id) => !known.has(id))) return { error: "في منتج في الترتيب اتمسح. حدّثي الصفحة وجربي تاني." };
  // The full order as it stands now (unordered products first, as shown), with the sent ones put in the sent
  // order in the places they held.
  const full = applyProductOrder([...products] as ShopProduct[], current).map((product) => product.id);
  const moved = new Set(ids);
  let next = 0;
  return { ids: full.map((id) => (moved.has(id) ? ids[next++] : id)) };
}

/** Products in the saved order: those not in it first (as given, newest first), then the saved ones. */
export function applyProductOrder<T extends Pick<ShopProduct, "id">>(products: readonly T[], order: readonly string[]): T[] {
  if (order.length === 0) return [...products];
  const place = new Map(order.map((id, index) => [id, index]));
  const fresh = products.filter((product) => !place.has(product.id));
  const placed = products.filter((product) => place.has(product.id)).toSorted((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0));
  return [...fresh, ...placed];
}
