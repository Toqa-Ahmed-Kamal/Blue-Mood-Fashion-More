import type { Metadata } from "next";

import { Checkout } from "@/components/platform/storefront";
import { StorefrontFrame } from "@/components/platform/storefront-frame";
import { loadStorefront } from "@/lib/platform/shop-page";
import { isSoldOut, SHOP_GOVERNORATES } from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { store } = await loadStorefront();
  return { title: `السلة | ${store.name}` };
}

/** Cart and delivery details of a store's shop. Only what the checkout needs is sent to the browser. */
export default async function ShopCheckoutPage() {
  const data = await loadStorefront();
  const { products, settings } = data.shop;
  // Live offers only, limited to the products customers can see.
  const visible = new Set(products.map((product) => product.id));
  const offers = data.marketing.offers.map((offer) => ({ ...offer, productIds: offer.productIds.filter((id) => visible.has(id)) })).filter((offer, index) => offer.productIds.length > 0 || data.marketing.offers[index].productIds.length === 0);
  return (
    <StorefrontFrame data={data}>
      <Checkout
        products={products.map((product) => ({ id: product.id, name: product.name, price: product.price, images: product.images.slice(0, 1), categoryId: product.categoryId, sizes: product.sizes, colors: product.colors, soldOut: isSoldOut(product), stock: product.stock }))}
        settings={{ defaultShippingFee: settings.defaultShippingFee, shippingFees: settings.shippingFees, freeShippingFrom: settings.freeShippingFrom, whatsapp: settings.whatsapp }}
        governorates={[...SHOP_GOVERNORATES]}
        offers={offers}
      />
    </StorefrontFrame>
  );
}
