// For the shop pages of a store other than Blue Mood (server components): the store, its settings and the
// products shown to customers (hidden ones never leave the server).
import { notFound } from "next/navigation";

import { EMPTY_MARKETING, type ShopMarketing } from "../shop-marketing.ts";
import { loadMarketing } from "../shop-marketing-store.ts";
import { loadShop, type Shop } from "../shop-store.ts";
import { isBm } from "../store-keys.ts";
import { currentStore } from "./page-context.ts";
import type { StoreState } from "./store-directory.ts";
import { loadStoreFeatures, type StoreFeatures } from "./store-features.ts";

/** marketing: the live offers only, and the reviews (a read failure shows the store without them). */
export type Storefront = { store: StoreState; shop: Shop; marketing: ShopMarketing; features: StoreFeatures };

export async function loadStorefront(): Promise<Storefront> {
  const store = await currentStore();
  if (isBm(store.id)) notFound();
  const features = await loadStoreFeatures(store.id);
  // Offers and reviews show only while the super admin leaves them on for this store.
  const [shop, marketing] = await Promise.all([loadShop(store.id), features.marketing ? loadMarketing(store.id).catch(() => EMPTY_MARKETING) : EMPTY_MARKETING]);
  return {
    store,
    shop: { ...shop, products: shop.products.filter((product) => !product.hidden) },
    marketing: { offers: marketing.offers.filter((offer) => offer.active), reviews: marketing.reviews },
    features,
  };
}
