import type { Metadata } from "next";

import { Checkout } from "@/components/platform/storefront";
import { StorefrontFrame } from "@/components/platform/storefront-frame";
import { loadStorefront } from "@/lib/platform/shop-page";
import { SHOP_GOVERNORATES } from "@/lib/shop";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { store } = await loadStorefront();
  return { title: `السلة | ${store.name}` };
}

/** Cart and delivery details of a store's shop. Only what the checkout needs is sent to the browser. */
export default async function ShopCheckoutPage() {
  const data = await loadStorefront();
  const { products, settings } = data.shop;
  return (
    <StorefrontFrame data={data}>
      <Checkout
        products={products.map(({ id, name, price, images, sizes, colors, soldOut }) => ({ id, name, price, images: images.slice(0, 1), sizes, colors, soldOut }))}
        settings={{ defaultShippingFee: settings.defaultShippingFee, shippingFees: settings.shippingFees, freeShippingFrom: settings.freeShippingFrom, whatsapp: settings.whatsapp }}
        governorates={[...SHOP_GOVERNORATES]}
      />
    </StorefrontFrame>
  );
}
