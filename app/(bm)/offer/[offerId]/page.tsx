import { notFound } from "next/navigation";

import { CatalogSync } from "@/components/catalog-sync";
import { OfferBuilder } from "@/components/offer-builder";
import { loadCustomProductsForPage } from "@/lib/custom-products-store";
import { landingPromotion } from "@/lib/site-data";
import { BM_STORE_ID } from "@/lib/store-keys";

type OfferPageProps = {
  params: Promise<{ offerId: string }>;
  /** ?edit=N: change the cart's offer N instead of adding a new one. */
  searchParams: Promise<{ edit?: string | string[] }>;
};

export default async function OfferPage({ params, searchParams }: OfferPageProps) {
  const { offerId } = await params;
  const { edit } = await searchParams;
  const editIndex = typeof edit === "string" && /^\d{1,2}$/.test(edit) ? Number(edit) : null;
  const offer = landingPromotion.options.find((item) => item.id === offerId);

  if (!offer) notFound();

  const { products, soldOut, prices, wasPrices, stats, bigSize, edits, offerLimited, christmasLimited, offerExcluded, bundles, order } = await loadCustomProductsForPage(BM_STORE_ID);
  return (
    <CatalogSync products={products} soldOut={soldOut} prices={prices} wasPrices={wasPrices} stats={stats} bigSize={bigSize} edits={edits} offerLimited={offerLimited} christmasLimited={christmasLimited} offerExcluded={offerExcluded} bundles={bundles} order={order}>
      <OfferBuilder initialOfferId={offer.id} editIndex={editIndex} />
    </CatalogSync>
  );
}
