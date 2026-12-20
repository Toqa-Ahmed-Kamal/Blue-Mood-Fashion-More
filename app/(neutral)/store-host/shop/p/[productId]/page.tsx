import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AddToCart, ProductGallery } from "@/components/platform/storefront";
import { StorefrontFrame } from "@/components/platform/storefront-frame";
import { loadStorefront } from "@/lib/platform/shop-page";
import { isSoldOut, shopImagePath } from "@/lib/shop";
import { offersFor } from "@/lib/shop-marketing";
import { whatsappLink } from "@/lib/shop-orders";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ productId: string }> };
const money = (value: number) => `${value.toLocaleString("en-US")} ج.م`;

async function find(props: Props) {
  const { productId } = await props.params;
  const data = await loadStorefront();
  const product = data.shop.products.find((item) => item.id === productId);
  if (!product) notFound();
  return { data, product };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { data, product } = await find(props);
  return {
    title: `${product.name} | ${data.store.name}`,
    description: product.description.slice(0, 160) || data.shop.settings.tagline || undefined,
    robots: { index: true, follow: true },
    openGraph: product.images[0] ? { images: [shopImagePath(product.images[0])] } : undefined,
  };
}

/** One product of a store's shop: photos, price, sizes / colours, add to cart, ask on WhatsApp. */
export default async function ShopProductPage(props: Props) {
  const { data, product } = await find(props);
  const section = data.shop.categories.find((category) => category.id === product.categoryId);
  const offers = offersFor(data.marketing.offers, product.id);
  const ask = data.shop.settings.whatsapp ? whatsappLink(data.shop.settings.whatsapp, `استفسار عن: ${product.name}`) : null;
  return (
    <StorefrontFrame data={data}>
      <nav className="sf-crumbs" aria-label="المسار">
        <Link href="/">الرئيسية</Link>
        {section && (
          <>
            <span aria-hidden="true">›</span>
            <Link href={`/#${section.id}`}>{section.name}</Link>
          </>
        )}
      </nav>
      <article className="sf-detail">
        <ProductGallery images={product.images} name={product.name} />
        <div className="sf-info">
          <h1>{product.name}</h1>
          <p className="sf-price sf-price-big">
            {money(product.price)}
            {product.wasPrice !== null && <s>{money(product.wasPrice)}</s>}
          </p>
          {offers.map((offer) => (
            <p key={offer.id} className="sf-offer-note">
              <strong>{offer.name}:</strong> أي {offer.count} قطع{offer.productIds.length ? " من منتجات العرض" : ""} بـ {money(offer.price)}. الخصم بيتحسب لوحده في السلة.
            </p>
          ))}
          <AddToCart product={{ id: product.id, name: product.name, price: product.price, sizes: product.sizes, colors: product.colors, soldOut: isSoldOut(product), stock: product.stock }} />
          {ask && <a className="platform-secondary sf-ask" href={ask} target="_blank" rel="noopener noreferrer">استفسار عبر واتساب</a>}
          {product.description && <p className="sf-pre sf-description">{product.description}</p>}
        </div>
      </article>
    </StorefrontFrame>
  );
}
