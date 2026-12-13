// "ضيفي معاهم" in the cart: a few products to add, picked from what she already chose. Pure (browser and tests).
//
// From the products sold singly that are on the store, not sold out and not in the cart: the sections of the pieces
// in her cart first (a pajama → pajamas), best sellers first in each (the store's "الأكثر مبيعاً" mark, then pieces
// sold), and at most a few. An empty cart gets the best sellers of the whole store.
import type { ResolvedCart } from "./cart.ts";
import { isSoldOut, priceOf, statOf, visibleCatalog, type CatalogProduct } from "./site-data.ts";

export const MAX_SUGGESTIONS = 6;

export function cartSuggestions(cart: Pick<ResolvedCart, "offers" | "items" | "bundles">, catalog: readonly CatalogProduct[] = visibleCatalog, max = MAX_SUGGESTIONS) {
  const inCart = [
    ...cart.offers.flatMap((offer) => offer.products),
    ...cart.items.map((line) => line.product),
    ...cart.bundles.flatMap((entry) => entry.products),
  ];
  const taken = new Set(inCart.map((product) => product.id));
  const sections = new Set(inCart.map((product) => product.category));
  const order = new Map(catalog.map((product, index) => [product.id, index]));
  const score = (product: CatalogProduct) => {
    const stat = statOf(product.id);
    return { same: sections.has(product.category) ? 1 : 0, best: stat?.best ? 1 : 0, sold: stat?.sold ?? 0 };
  };
  return catalog
    .filter((product) => !taken.has(product.id) && !isSoldOut(product.id) && priceOf(product) !== null)
    .map((product) => ({ product, ...score(product) }))
    .toSorted((a, b) => b.same - a.same || b.best - a.best || b.sold - a.sold || (order.get(a.product.id) ?? 0) - (order.get(b.product.id) ?? 0))
    .slice(0, max)
    .map((entry) => entry.product);
}
