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
  return (
    <StorefrontFrame data={data}>
      <Checkout
        products={products.map((product) => ({ id: product.id, name: product.name, price: product.price, images: product.images.slice(0, 1), sizes: product.sizes, colors: product.colors, soldOut: isSoldOut(product), stock: product.stock }))}
        settings={{ defaultShippingFee: settings.defaultShippingFee, shippingFees: settings.shippingFees, freeShippingFrom: settings.freeShippingFrom, whatsapp: settings.whatsapp }}
        governorates={[...SHOP_GOVERNORATES]}
      />
    </StorefrontFrame>
  );
}
