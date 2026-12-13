"use client";

import Image from "next/image";
import { isStoredPhoto } from "@/lib/custom-products";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Check, ChevronRight, Expand, X } from "lucide-react";

import { FitNote, QuickView } from "@/components/product-card";
import { OfferCountdown } from "@/components/promo";
import { SiteHeader } from "@/components/store-chrome";
import { MAX_CART_OFFERS, putCartOffer } from "@/lib/cart";
import { updateCart, useCart } from "@/lib/cart-store";
import { trackAddOfferToCart } from "@/lib/meta-pixel";
import { formatEGP } from "@/lib/format";
import {
  findOffer,
  findProduct,
  isLimitedIn,
  isOfferExcluded,
  isSoldOut,
  OFFER_ANCHORS,
  OFFER_TITLES,
  offerOptions,
  optionPrice,
  productsIn,
  type CatalogProduct,
  type LandingPromotionOption,
  type LandingPromotionOptionId,
} from "@/lib/site-data";

type OfferCategory = "winter-pajamas" | "wearable-blankets";

const tabLabels: Record<OfferCategory, string> = {
  "winter-pajamas": "بيجامات",
  "wearable-blankets": "بلانكيت",
};

function limitFor(offerId: LandingPromotionOptionId, category: OfferCategory) {
  const offer = findOffer(offerId)!;
  return category === "winter-pajamas" ? offer.pajamaCount : offer.wearableBlanketCount;
}

/** Keeps as many of the current picks as the newly chosen offer allows. */
function fitSelectionToOffer(ids: string[], offerId: LandingPromotionOptionId) {
  const used: Record<OfferCategory, number> = { "winter-pajamas": 0, "wearable-blankets": 0 };
  return ids.filter((id) => {
    const product = findProduct(id);
    if (!product || (product.category !== "winter-pajamas" && product.category !== "wearable-blankets")) return false;
    if (used[product.category] >= limitFor(offerId, product.category)) return false;
    used[product.category] += 1;
    return true;
  });
}

/** Only one pajama of the package's "one per offer" group: later ones are dropped (not explained to the customer). */
function keepOneLimited(ids: string[], option: LandingPromotionOption) {
  let limited = 0;
  return ids.filter((id) => !isLimitedIn(option, findProduct(id)) || ++limited <= 1);
}

/** `editIndex`: the offer of the cart being changed ("تعديل" in the cart); null = a new offer, added next to the others. */
export function OfferBuilder({ initialOfferId, editIndex = null }: { initialOfferId: LandingPromotionOptionId; editIndex?: number | null }) {
  const router = useRouter();
  const cart = useCart();
  const [offerId, setOfferId] = useState<LandingPromotionOptionId>(initialOfferId);
  // null until the customer touches the selection, so an offer already in the cart is shown for editing.
  const [draft, setDraft] = useState<string[] | null>(null);
  const [tab, setTab] = useState<OfferCategory>("winter-pajamas");
  const [notice, setNotice] = useState("");
  const [quickView, setQuickView] = useState<CatalogProduct | null>(null);

  const offer = findOffer(offerId)!;
  const editing = editIndex !== null ? cart.offers[editIndex] ?? null : null;
  const savedIds = editing?.offerId === offerId ? editing.productIds : [];
  // A piece that sold out meanwhile is dropped from the selection (it can no longer be ordered).
  const selectedIds = keepOneLimited((draft ?? savedIds).filter((id) => !isSoldOut(id) && !isOfferExcluded(findProduct(id))), offer);
  const isLimited = (product: CatalogProduct | undefined) => isLimitedIn(offer, product);
  // Only the packages of the same offer are offered to switch between (winter ↔ winter).
  const packages = offerOptions(offer.offer);
  const price = optionPrice(offer);
  const selected = selectedIds.map(findProduct).filter((product): product is CatalogProduct => product !== undefined);
  const neededTotal = offer.pajamaCount + offer.wearableBlanketCount;
  const countOf = (category: OfferCategory) => selected.filter((product) => product.category === category).length;
  const limitedPicked = selected.some(isLimited);
  const isComplete = countOf("winter-pajamas") === offer.pajamaCount && countOf("wearable-blankets") === offer.wearableBlanketCount;
  const tabs: OfferCategory[] = offer.wearableBlanketCount > 0 ? ["winter-pajamas", "wearable-blankets"] : ["winter-pajamas"];
  const activeTab = tabs.includes(tab) ? tab : "winter-pajamas";
  // A new offer goes next to the ones already in the cart (up to MAX_CART_OFFERS).
  const otherOffers = editing ? 0 : cart.offers.length;
  const cartFull = !editing && otherOffers >= MAX_CART_OFFERS;

  function chooseOffer(nextId: LandingPromotionOptionId) {
    if (nextId === offerId) return;
    setDraft(fitSelectionToOffer(selectedIds, nextId));
    setOfferId(nextId);
    setNotice("");
    router.replace(`/offer/${nextId}${editing ? `?edit=${editIndex}` : ""}`, { scroll: false });
  }

  function toggle(product: CatalogProduct) {
    if (product.category !== "winter-pajamas" && product.category !== "wearable-blankets") return;
    if (selectedIds.includes(product.id)) {
      setDraft(selectedIds.filter((id) => id !== product.id));
      setNotice("");
      return;
    }
    if (isSoldOut(product.id)) {
      setNotice(`${product.name}: نفدت الكمية. اختاري موديل تاني.`);
      return;
    }
    if (limitedPicked && isLimited(product)) return;
    const limit = limitFor(offerId, product.category);
    if (countOf(product.category) >= limit) {
      setNotice(`اخترتي ${limit} ${tabLabels[product.category]} خلاص. شيلي واحدة الأول عشان تبدليها.`);
      return;
    }
    const next = [...selectedIds, product.id];
    setDraft(next);
    setNotice("");

    // Jump to the next category that still needs a pick.
    const nextCounts = (category: OfferCategory) => next.map(findProduct).filter((item) => item?.category === category).length;
    if (product.category === "winter-pajamas" && nextCounts("winter-pajamas") === offer.pajamaCount && offer.wearableBlanketCount > nextCounts("wearable-blankets")) {
      setTab("wearable-blankets");
    }
  }

  function confirm() {
    if (!isComplete || cartFull) return;
    updateCart((current) => putCartOffer(current, { offerId, productIds: selectedIds }, editing ? editIndex : null));
    trackAddOfferToCart(offerId, selectedIds);
    router.push("/checkout");
  }

  // After one "one per offer" pajama is picked, the others are simply not offered.
  // Pieces kept out of the offer (factory price 270+) are never offered.
  const visibleProducts = productsIn(activeTab).filter((product) => !isOfferExcluded(product) && (!limitedPicked || !isLimited(product) || selectedIds.includes(product.id)));
  const tabFull = countOf(activeTab) >= limitFor(offerId, activeTab);

  return (
    <div className="store builder-page" dir="rtl">
      <SiteHeader />

      <main className="container builder">
        <Link href={`/#${OFFER_ANCHORS[offer.offer]}`} className="back-link"><ChevronRight size={18} /> رجوع للمتجر</Link>

        <header className={`builder-head${offer.offer === "christmas" ? " christmas" : ""}`}>
          <span className="eyebrow">{OFFER_TITLES[offer.offer]} · {formatEGP(price)}</span>
          <h1>كوّني عرضك</h1>
          <p>{packages.length > 1 ? "اختاري الباقة، وبعدين دوسي على القطع اللي عاجباكي." : `${offer.description} ودوسي على القطع اللي عاجباكي.`} كل موديل مرة واحدة بس.</p>
          {offer.offer === "winter" && <OfferCountdown />}
        </header>

        {packages.length > 1 && <div className="segmented" role="radiogroup" aria-label="نوع الباقة">
          {packages.map((option) => (
            <button
              type="button"
              role="radio"
              aria-checked={option.id === offerId}
              className={option.id === offerId ? "active" : ""}
              onClick={() => chooseOffer(option.id)}
              key={option.id}
            >
              <strong>{option.label}</strong>
              <small>{formatEGP(optionPrice(option))}</small>
            </button>
          ))}
        </div>}

        {tabs.length > 1 && (
          <div className="tabs" role="tablist" aria-label="نوع القطع">
            {tabs.map((category) => (
              <button
                type="button"
                role="tab"
                aria-selected={category === activeTab}
                className={category === activeTab ? "active" : ""}
                onClick={() => setTab(category)}
                key={category}
              >
                {tabLabels[category]}
                <span className={countOf(category) === limitFor(offerId, category) ? "tab-count done" : "tab-count"}>
                  {countOf(category)}/{limitFor(offerId, category)}
                </span>
              </button>
            ))}
          </div>
        )}

        <p className="builder-notice" role="status" aria-live="polite">{notice}</p>

        <div className="pick-grid">
          {visibleProducts.map((product) => {
            const isSelected = selectedIds.includes(product.id);
            const order = selectedIds.indexOf(product.id) + 1;
            const soldOut = isSoldOut(product.id);
            return (
              <div className={`pick-card${isSelected ? " selected" : ""}${!isSelected && (tabFull || soldOut) ? " muted" : ""}${soldOut ? " sold-out" : ""}`} key={product.id}>
                <button type="button" className="pick-toggle" aria-pressed={isSelected} aria-disabled={soldOut} onClick={() => toggle(product)}>
                  <span className="pick-media">
                    <Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt={product.imageAlt} fill sizes="(max-width: 640px) 50vw, (max-width: 1100px) 33vw, 25vw" />
                    <span className="pick-check" aria-hidden="true">{isSelected ? order : <Check size={16} />}</span>
                  </span>
                  <span className="pick-name">{product.name}</span>
                  <FitNote product={product} />
                  <span className="pick-state">{soldOut ? "نفدت الكمية" : isSelected ? "مختارة · دوسي للإلغاء" : tabFull ? "العدد كمل" : "دوسي للاختيار"}</span>
                </button>
                <button type="button" className="pick-zoom" onClick={() => setQuickView(product)} aria-label={`عرض صورة ${product.name} بالكامل`}>
                  <Expand size={15} />
                </button>
              </div>
            );
          })}
        </div>
      </main>

      <div className="builder-tray" role="region" aria-label="القطع المختارة">
        <div className="container tray-inner">
          <div className="tray-slots">
            {Array.from({ length: neededTotal }, (_, index) => {
              const product = selected[index];
              return product ? (
                <button type="button" className="tray-slot filled" key={product.id} onClick={() => toggle(product)} aria-label={`شيلي ${product.name}`}>
                  <Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt="" fill sizes="56px" />
                  <span className="tray-remove"><X size={12} /></span>
                </button>
              ) : (
                <span className="tray-slot" key={`empty-${index}`}>{index + 1}</span>
              );
            })}
          </div>
          <div className="tray-cta">
            <span className="tray-progress">
              {isComplete ? "العرض كامل ✓" : `فاضل ${neededTotal - selected.length} من ${neededTotal}`}
              {cartFull ? <small>في السلة {MAX_CART_OFFERS} عروض، ودي أكتر حاجة في الطلب الواحد</small> : otherOffers > 0 && <small>{otherOffers === 1 ? "ده هيبقى عرض تاني في السلة" : `ده هيبقى العرض رقم ${otherOffers + 1} في السلة`}</small>}
            </span>
            <button type="button" className="btn btn-primary" disabled={!isComplete || cartFull} onClick={confirm}>
              كمّلي الطلب <ArrowLeft size={18} />
            </button>
          </div>
        </div>
      </div>

      <QuickView
        product={quickView}
        onClose={() => setQuickView(null)}
        action={quickView && (
          <button type="button" className="btn btn-dark btn-block" onClick={() => { toggle(quickView); setQuickView(null); }}>
            {selectedIds.includes(quickView.id) ? "شيليها من العرض" : "اختاريها في العرض"}
          </button>
        )}
      />
    </div>
  );
}
