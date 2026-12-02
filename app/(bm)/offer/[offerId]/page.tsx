import { notFound } from "next/navigation";

import { CatalogSync } from "@/components/catalog-sync";
import { OfferBuilder } from "@/components/offer-builder";
import { loadCustomProductsForPage } from "@/lib/custom-products-store";
import { landingPromotion } from "@/lib/site-data";
import { BM_STORE_ID } from "@/lib/store-keys";

type OfferPageProps = {
  params: Promise<{ offerId: string }>;
};

export default async function OfferPage({ params }: OfferPageProps) {
  const { offerId } = await params;
  const offer = landingPromotion.options.find((item) => item.id === offerId);

  if (!offer) notFound();

  const { products, soldOut, prices, wasPrices, stats, bigSize, edits, offerLimited, christmasLimited, offerExcluded, bundles } = await loadCustomProductsForPage(BM_STORE_ID);
  return (
    <CatalogSync products={products} soldOut={soldOut} prices={prices} wasPrices={wasPrices} stats={stats} bigSize={bigSize} edits={edits} offerLimited={offerLimited} christmasLimited={christmasLimited} offerExcluded={offerExcluded} bundles={bundles}>
      <OfferBuilder initialOfferId={offer.id} />
    </CatalogSync>
  );
}
