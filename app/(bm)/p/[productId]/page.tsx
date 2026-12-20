import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CatalogSync } from "@/components/catalog-sync";
import { ProductPage } from "@/components/product-page";
import { loadCustomProductsForPage } from "@/lib/custom-products-store";
import { categoryInfo, findProduct, isOnStore, isSoldOut, priceOf, setCustomProducts, setPriceOverrides, setProductEdits, setSoldOut } from "@/lib/site-data";
import { BM_STORE_ID } from "@/lib/store-keys";

// Same data as the home page: cached, refreshed every minute and right after an admin change.
export const revalidate = 60;

type Props = { params: Promise<{ productId: string }> };

/** The piece, with the admin's products, edits, prices and sold-out list applied; 404 when it's not on the store. */
async function load(props: Props) {
  const { productId } = await props.params;
  const data = await loadCustomProductsForPage(BM_STORE_ID);
  setProductEdits(data.edits);
  setCustomProducts(data.products);
  setPriceOverrides(data.prices);
  setSoldOut(data.soldOut);
  const product = findProduct(decodeURIComponent(productId));
  if (!product || !isOnStore(product) || product.pending || product.removed) notFound();
  return { data, product };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { product } = await load(props);
  const price = priceOf(product);
  const description = `${product.imageAlt}. ${price !== null ? `بـ ${price} جنيه، ` : ""}شحن لكل محافظات مصر والمعاينة متاحة قبل الاستلام.`;
  return {
    title: `${product.name} | Blue Mood`,
    description,
    alternates: { canonical: `/p/${product.id}` },
    openGraph: {
      title: product.name,
      description,
      type: "website",
      siteName: "Blue Mood",
      locale: "ar_EG",
      url: `/p/${product.id}`,
      images: [{ url: product.image, alt: product.imageAlt }],
    },
    twitter: { card: "summary_large_image", title: product.name, description, images: [product.image] },
  };
}

export default async function Page(props: Props) {
  const { data, product } = await load(props);
  const price = priceOf(product);
  // Google's product card: name, photo, price and stock.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.imageAlt,
    image: [product.image],
    sku: product.id,
    category: categoryInfo[product.category].label,
    brand: { "@type": "Brand", name: "Blue Mood" },
    ...(price !== null && {
      offers: {
        "@type": "Offer",
        price,
        priceCurrency: "EGP",
        availability: isSoldOut(product.id) ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
      },
    }),
  };
  return (
    <CatalogSync products={data.products} soldOut={data.soldOut} prices={data.prices} wasPrices={data.wasPrices} stats={data.stats} bigSize={data.bigSize} edits={data.edits} offerLimited={data.offerLimited} christmasLimited={data.christmasLimited} offerExcluded={data.offerExcluded} bundles={data.bundles} order={data.order}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <ProductPage key={product.id} productId={product.id} />
    </CatalogSync>
  );
}
