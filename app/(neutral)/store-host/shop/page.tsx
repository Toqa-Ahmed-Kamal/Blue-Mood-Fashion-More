import type { Metadata } from "next";
import Link from "next/link";

import { NeutralMessage } from "@/components/platform/neutral-message";
import { StorefrontFrame } from "@/components/platform/storefront-frame";
import { loadStorefront } from "@/lib/platform/shop-page";
import { isSoldOut, shopImagePath, type ShopProduct } from "@/lib/shop";
import { offersFor, type ShopOffer, type ShopReview } from "@/lib/shop-marketing";
import { storeTexts } from "@/messages/ar";

export const dynamic = "force-dynamic";

const money = (value: number) => `${value.toLocaleString("en-US")} ج.م`;

export async function generateMetadata(): Promise<Metadata> {
  const { store, shop } = await loadStorefront();
  const logo = shop.settings.logoImageId ? shopImagePath(shop.settings.logoImageId) : undefined;
  return {
    title: store.name,
    description: shop.settings.tagline || undefined,
    robots: { index: true, follow: true },
    icons: logo ? { icon: logo } : undefined,
  };
}

function ProductCard({ product, offer }: { product: ShopProduct; offer?: ShopOffer }) {
  return (
    <li className="sf-product">
      <Link href={`/p/${product.id}`}>
        {product.images[0] ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={shopImagePath(product.images[0])} alt={product.name} loading="lazy" />
        ) : (
          <div className="sf-no-photo" />
        )}
        {isSoldOut(product) && <span className="sf-badge">نفدت الكمية</span>}
        {!isSoldOut(product) && product.wasPrice !== null && <span className="sf-badge sf-badge-sale">خصم {Math.round((1 - product.price / product.wasPrice) * 100)}%</span>}
        {!isSoldOut(product) && product.wasPrice === null && offer && <span className="sf-badge sf-badge-sale">عرض</span>}
        <strong>{product.name}</strong>
        <span className="sf-price">
          {money(product.price)}
          {product.wasPrice !== null && <s>{money(product.wasPrice)}</s>}
        </span>
      </Link>
    </li>
  );
}

/** The store's live offers, above the products. */
function OffersBanner({ offers }: { offers: ShopOffer[] }) {
  if (offers.length === 0) return null;
  return (
    <section className="sf-offers" aria-label="العروض">
      {offers.map((offer) => (
        <div key={offer.id} className="sf-offer">
          <strong>{offer.name}</strong>
          <span>أي {offer.count} قطع{offer.productIds.length ? " من منتجات العرض" : ""} بـ {money(offer.price)}. الخصم بيتحسب لوحده في السلة.</span>
        </div>
      ))}
    </section>
  );
}

/** Customers' photos / messages the owner added, in her order. */
function Reviews({ reviews }: { reviews: ShopReview[] }) {
  if (reviews.length === 0) return null;
  return (
    <section className="sf-group" aria-labelledby="sf-reviews">
      <h2 id="sf-reviews">آراء العملاء</h2>
      <ul className="sf-reviews">
        {reviews.map((review) => (
          <li key={review.id}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shopImagePath(review.imageId)} alt={review.caption || (review.name ? `رأي ${review.name}` : "رأي عميلة")} loading="lazy" />
            {(review.name || review.caption) && (
              <p>
                {review.name && <strong>{review.name}</strong>}
                {review.name && review.caption && " · "}
                {review.caption}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Home of a store's shop: its sections in the owner's order, then products without a section. */
export default async function ShopHome() {
  const data = await loadStorefront();
  const { products, categories, settings } = data.shop;
  const { offers, reviews } = data.marketing;
  if (products.length === 0) return <NeutralMessage title={storeTexts.preparingTitle} body={storeTexts.preparingBody} />;
  const known = new Set(categories.map((category) => category.id));
  const groups = [
    ...categories.map((category) => ({ id: category.id, name: category.name, description: category.description ?? "", items: products.filter((product) => product.categoryId === category.id) })),
    { id: "other", name: categories.length ? "منتجات أخرى" : "المنتجات", description: "", items: products.filter((product) => !product.categoryId || !known.has(product.categoryId)) },
  ].filter((group) => group.items.length > 0);
  // Available first inside each section.
  for (const group of groups) group.items.sort((a, b) => Number(isSoldOut(a)) - Number(isSoldOut(b)));
  return (
    <StorefrontFrame data={data}>
      {settings.tagline && <p className="sf-tagline">{settings.tagline}</p>}
      <OffersBanner offers={offers} />
      {groups.length > 1 && (
        <nav className="sf-sections" aria-label="الأقسام">
          {groups.map((group) => <a key={group.id} href={`#${group.id}`}>{group.name}</a>)}
        </nav>
      )}
      {groups.map((group) => (
        <section key={group.id} id={group.id} className="sf-group">
          <h2>{group.name}</h2>
          {group.description && <p className="sf-group-note">{group.description}</p>}
          <ul className="sf-grid">
            {group.items.map((product) => <ProductCard key={product.id} product={product} offer={offersFor(offers, product.id)[0]} />)}
          </ul>
        </section>
      ))}
      <Reviews reviews={reviews} />
    </StorefrontFrame>
  );
}
