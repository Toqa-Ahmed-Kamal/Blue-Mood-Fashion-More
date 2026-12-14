"use client";

import Image from "next/image";
import { isStoredPhoto } from "@/lib/custom-products";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, Check, Expand, Minus, Plus, X } from "lucide-react";

import { PriceCountdown, SocialProof } from "@/components/promo";
import { AskOnWhatsApp } from "@/components/whatsapp";
import { addCartItem, setCartItemQuantity, MAX_ITEM_QUANTITY } from "@/lib/cart";
import { updateCart, useCart } from "@/lib/cart-store";
import { formatEGP } from "@/lib/format";
import { trackCartRemove, trackProductView } from "@/lib/journey-tracker";
import { trackAddToCart } from "@/lib/meta-pixel";
import { fitNoteFor } from "@/lib/order-flow";
import { categoryInfo, discountPercentOf, isBigSize, isOfferExcluded, isSoldOut, landingPromotion, offerCategories, offerPrice, priceOf, statOf, wasPriceOf, type CatalogProduct } from "@/lib/site-data";

function offerLinkFor(product: CatalogProduct) {
  return product.category === "wearable-blankets"
    ? `/offer/${landingPromotion.options[1].id}`
    : `/offer/${landingPromotion.options[0].id}`;
}

/** Add-to-cart stepper for singly sold pieces, or a link into the offer builder. */
export function ProductAction({ product }: { product: CatalogProduct }) {
  const cart = useCart();
  const price = priceOf(product);

  if (isSoldOut(product.id)) {
    return (
      <button type="button" className="btn btn-outline btn-block sold-out-btn" disabled aria-disabled="true">
        نفدت الكمية
      </button>
    );
  }

  if (price === null) {
    return (
      <Link href={offerLinkFor(product)} className="btn btn-outline btn-block">
        اختاريها في العرض <ArrowLeft size={16} />
      </Link>
    );
  }

  const quantity = cart.items.find((item) => item.productId === product.id)?.quantity ?? 0;
  const add = () => {
    updateCart((current) => addCartItem(current, product.id));
    trackAddToCart(product);
  };
  if (quantity === 0) {
    return (
      <button type="button" className="btn btn-dark btn-block" onClick={add}>
        <Plus size={17} /> أضيفي للسلة
      </button>
    );
  }

  return (
    <div className="stepper" role="group" aria-label={`كمية ${product.name}`}>
      <button type="button" onClick={add} disabled={quantity >= MAX_ITEM_QUANTITY} aria-label="زيادة">
        <Plus size={16} />
      </button>
      <span aria-live="polite"><Check size={14} /> {quantity} في السلة</span>
      <button type="button" onClick={() => { updateCart((current) => setCartItemQuantity(current, product.id, quantity - 1)); trackCartRemove(product.id); }} aria-label="تقليل">
        <Minus size={16} />
      </button>
    </div>
  );
}

export function FitNote({ product }: { product: CatalogProduct }) {
  const note = fitNoteFor(product.category, product.maxWeightKg);
  return note ? <span className="fit-note">{note}</span> : null;
}

export function PriceTag({ product }: { product: CatalogProduct }) {
  const price = priceOf(product);
  if (price === null) return <span className="price-tag offer-only">ضمن عرض الـ {offerPrice()}</span>;
  const was = wasPriceOf(product);
  const timer = isSoldOut(product.id) ? null : <PriceCountdown />;
  if (was === null) return <><span className="price-tag">{formatEGP(price)}</span>{timer}</>;
  return (
    <>
      <span className="price-tag on-sale">
        {formatEGP(price)}
        <s className="price-was" aria-label={`بدل ${formatEGP(was)}`}>بدل {formatEGP(was)}</s>
        <span className="price-off">خصم {discountPercentOf(product)}٪</span>
      </span>
      {timer}
    </>
  );
}

/** Pieces that also fit the winter offer point to it. */
export function OfferHint({ product }: { product: CatalogProduct }) {
  if (isSoldOut(product.id) || isOfferExcluded(product) || !offerCategories.includes(product.category) || priceOf(product) === null) return null;
  return (
    <Link href={offerLinkFor(product)} className="offer-hint">
      أو ضمن عرض ٤ قطع بـ {offerPrice()}
    </Link>
  );
}

export function ProductCard({ product, onQuickView }: { product: CatalogProduct; onQuickView: (product: CatalogProduct) => void }) {
  return (
    <article className={`product-card${isSoldOut(product.id) ? " sold-out" : ""}`}>
      <button type="button" className="product-media" onClick={() => onQuickView(product)} aria-label={`عرض صورة ${product.name} بالكامل`}>
        <Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt={product.imageAlt} fill sizes="(max-width: 640px) 50vw, (max-width: 1100px) 33vw, 25vw" />
        {isSoldOut(product.id) && <span className="sold-out-badge">نفدت الكمية</span>}
        {!isSoldOut(product.id) && discountPercentOf(product) !== null && <span className="sale-badge">خصم {discountPercentOf(product)}٪</span>}
        {!isSoldOut(product.id) && statOf(product.id)?.best && <span className="best-badge">الأكثر مبيعًا</span>}
        <span className="media-zoom" aria-hidden="true"><Expand size={16} /></span>
      </button>
      <div className="product-body">
        <span className="product-kicker">{categoryInfo[product.category].singular}{isBigSize(product.id) && <span className="big-size-tag">Big Size</span>}</span>
        <h3><Link href={`/p/${encodeURIComponent(product.id)}`} className="product-name-link">{product.name}</Link></h3>
        <SocialProof product={product} />
        <FitNote product={product} />
        <PriceTag product={product} />
        <ProductAction product={product} />
        <OfferHint product={product} />
        <AskOnWhatsApp product={product} withLink />
      </div>
    </article>
  );
}

export function QuickView({ product, onClose, action }: {
  product: CatalogProduct | null;
  onClose: () => void;
  /** Overrides the default cart action (used by the offer builder). */
  action?: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (product && !dialog.open) dialog.showModal();
    if (!product && dialog.open) dialog.close();
    if (product) trackProductView(product.id);
  }, [product]);

  return (
    <dialog
      ref={dialogRef}
      className="quick-view"
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      aria-label={product?.name}
    >
      {product && (
        <div className="quick-view-inner">
          <button type="button" className="icon-btn quick-view-close" onClick={onClose} aria-label="إغلاق"><X size={22} /></button>
          <div className="quick-view-media">
            <Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt={product.imageAlt} fill sizes="(max-width: 800px) 100vw, 55vw" />
          </div>
          <div className="quick-view-body">
            <span className="product-kicker">{categoryInfo[product.category].singular}{isBigSize(product.id) && <span className="big-size-tag">Big Size</span>}</span>
            <h2>{product.name}</h2>
            <Link href={`/p/${encodeURIComponent(product.id)}`} className="quick-view-page-link">افتحي صفحة القطعة</Link>
            <SocialProof product={product} />
            <FitNote product={product} />
            <PriceTag product={product} />
            <p>{product.imageAlt}.</p>
            {action ?? <><ProductAction product={product} /><OfferHint product={product} /></>}
            <AskOnWhatsApp product={product} variant="button" withLink />
          </div>
        </div>
      )}
    </dialog>
  );
}
