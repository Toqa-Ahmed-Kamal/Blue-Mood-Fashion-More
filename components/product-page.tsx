"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Check, Eye, Link2, RotateCcw, Share2, Truck } from "lucide-react";

import { FitNote, OfferHint, PriceTag, ProductAction, ProductCard, QuickView } from "@/components/product-card";
import { SocialProof } from "@/components/promo";
import { CartBar, SiteFooter, SiteHeader } from "@/components/store-chrome";
import { AskOnWhatsApp } from "@/components/whatsapp";
import { isStoredPhoto } from "@/lib/custom-products";
import { categoryInfo, findProduct, isBigSize, isSoldOut, productsIn, type CatalogProduct } from "@/lib/site-data";

/** Shares the page's link (phone share sheet), or copies it where sharing isn't offered. */
function ShareButton({ product }: { product: CatalogProduct }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = `${window.location.origin}/p/${encodeURIComponent(product.id)}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: product.name, text: `${product.name} من Blue Mood`, url });
        return;
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("انسخي اللينك", url);
    }
  };
  return (
    <button type="button" className="btn btn-outline btn-block share-btn" onClick={share}>
      {copied ? <><Check size={16} /> اتنسخ اللينك</> : <><Share2 size={16} /> شاركي القطعة</>}
    </button>
  );
}

/** One piece on its own page (/p/<id>): photo, price, order buttons, WhatsApp, and similar pieces. */
export function ProductPage({ productId }: { productId: string }) {
  const [quickView, setQuickView] = useState<CatalogProduct | null>(null);
  const product = findProduct(productId);
  if (!product) return null;
  const info = categoryInfo[product.category];
  const similar = productsIn(product.category).filter((item) => item.id !== product.id).slice(0, 8);

  return (
    <>
      <SiteHeader />
      <main className="product-page">
        <div className="container">
          <nav className="product-page-crumbs" aria-label="مكانك في المتجر">
            <Link href="/">الرئيسية</Link>
            <span aria-hidden="true">/</span>
            <Link href={`/#${info.anchor}`}>{info.label}</Link>
          </nav>
          <article className={`product-page-main${isSoldOut(product.id) ? " sold-out" : ""}`}>
            <div className="product-page-media">
              <Image unoptimized={isStoredPhoto(product.image)} src={product.image} alt={product.imageAlt} fill priority sizes="(max-width: 900px) 100vw, 50vw" />
              {isSoldOut(product.id) && <span className="sold-out-badge">نفدت الكمية</span>}
            </div>
            <div className="product-page-body">
              <span className="product-kicker">{info.singular}{isBigSize(product.id) && <span className="big-size-tag">Big Size</span>}</span>
              <h1>{product.name}</h1>
              <SocialProof product={product} />
              <FitNote product={product} />
              <PriceTag product={product} />
              <p className="product-page-desc">{product.imageAlt}.</p>
              <ProductAction product={product} />
              <OfferHint product={product} />
              <AskOnWhatsApp product={product} variant="button" withLink />
              <ShareButton product={product} />
              <ul className="product-page-trust">
                <li><Truck size={16} aria-hidden="true" /> شحن لكل محافظات مصر</li>
                <li><Eye size={16} aria-hidden="true" /> المعاينة متاحة قبل ما تستلمي</li>
                <li><RotateCcw size={16} aria-hidden="true" /> لو مش مناسبة بترجعيها مع المندوب</li>
              </ul>
            </div>
          </article>

          {similar.length > 0 && (
            <section className="product-page-similar" aria-labelledby="similar-title">
              <div className="product-page-similar-head">
                <h2 id="similar-title">{info.label} تانية</h2>
                <Link href={`/#${info.anchor}`}>كل {info.label} <ArrowLeft size={15} aria-hidden="true" /></Link>
              </div>
              <div className="product-grid">
                {similar.map((item) => <ProductCard key={item.id} product={item} onQuickView={setQuickView} />)}
              </div>
            </section>
          )}
          <p className="product-page-home"><Link href="/"><Link2 size={15} aria-hidden="true" /> كل قطع Blue Mood</Link></p>
        </div>
      </main>
      <QuickView product={quickView} onClose={() => setQuickView(null)} />
      <CartBar />
      <SiteFooter />
    </>
  );
}
