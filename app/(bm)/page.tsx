import { BlueMoodHome } from "@/components/blue-mood-home";
import { CatalogSync } from "@/components/catalog-sync";
import { loadCustomProductsForPage } from "@/lib/custom-products-store";
import { loadReviewsForPage } from "@/lib/reviews-store";
import { BM_STORE_ID } from "@/lib/store-keys";

// Products added from the admin: cached, refreshed every minute and right after an admin change.
export const revalidate = 60;

export default async function Home() {
  const [{ products, soldOut, prices, wasPrices, stats, bigSize, edits, offerLimited, christmasLimited, offerExcluded, bundles, order }, reviews] = await Promise.all([loadCustomProductsForPage(BM_STORE_ID), loadReviewsForPage(BM_STORE_ID)]);
  return (
    <CatalogSync products={products} soldOut={soldOut} prices={prices} wasPrices={wasPrices} stats={stats} bigSize={bigSize} edits={edits} offerLimited={offerLimited} christmasLimited={christmasLimited} offerExcluded={offerExcluded} bundles={bundles} order={order}>
      <BlueMoodHome reviews={reviews} />
    </CatalogSync>
  );
}
