// For the shop pages of a store other than Blue Mood (server components): the store, its settings and the
// products shown to customers (hidden ones never leave the server).
import { notFound } from "next/navigation";

import { loadShop, type Shop } from "../shop-store.ts";
import { isBm } from "../store-keys.ts";
import { currentStore } from "./page-context.ts";
import type { StoreState } from "./store-directory.ts";

export type Storefront = { store: StoreState; shop: Shop };

export async function loadStorefront(): Promise<Storefront> {
  const store = await currentStore();
  if (isBm(store.id)) notFound();
  const shop = await loadShop(store.id);
  return { store, shop: { ...shop, products: shop.products.filter((product) => !product.hidden) } };
}
