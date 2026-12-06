import type { Metadata } from "next";
import Link from "next/link";

import { NeutralMessage } from "@/components/platform/neutral-message";
import { StorefrontFrame } from "@/components/platform/storefront-frame";
import { loadStorefront } from "@/lib/platform/shop-page";
import { isSoldOut, shopImagePath, type ShopProduct } from "@/lib/shop";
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

function ProductCard({ product }: { product: ShopProduct }) {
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
        <strong>{product.name}</strong>
        <span className="sf-price">
          {money(product.price)}
          {product.wasPrice !== null && <s>{money(product.wasPrice)}</s>}
        </span>
      </Link>
    </li>
  );
}

/** Home of a store's shop: its sections in the owner's order, then products without a section. */
export default async function ShopHome() {
  const data = await loadStorefront();
  const { products, categories, settings } = data.shop;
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
            {group.items.map((product) => <ProductCard key={product.id} product={product} />)}
          </ul>
        </section>
      ))}
    </StorefrontFrame>
  );
}
