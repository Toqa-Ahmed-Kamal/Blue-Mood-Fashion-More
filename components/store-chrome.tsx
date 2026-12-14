"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Menu, MessageCircle, ShoppingBag, X } from "lucide-react";

import { OfferCountdown, useOfferIsRunning } from "@/components/promo";
import { WhatsAppFloat } from "@/components/whatsapp";
import { cartPieceCount, resolveCart } from "@/lib/cart";
import { useCart } from "@/lib/cart-store";
import { formatEGP, piecesLabel } from "@/lib/format";
import { blueMoodWhatsAppNumber, createWhatsAppUrl } from "@/lib/order-flow";
import { availableBundles } from "@/lib/bundles";
import { categoryInfo, categoryOrder, isBigSize, offerPrice, visibleCatalog } from "@/lib/site-data";


/** Menu links; "بيج سايز" (a filter of the home page's search) only while it has products. */
function navLinksNow() {
  const bigSize = visibleCatalog.some((product) => isBigSize(product.id)) ? [{ href: "/?size=big#shop", label: "بيج سايز" }] : [];
  const bundles = availableBundles().length > 0 ? [{ href: "/#bundles", label: "عروض خاصة" }] : [];
  const categoryLinks = categoryOrder
    .filter((category) => visibleCatalog.some((product) => product.category === category))
    .map((category) => ({ href: `/#${categoryInfo[category].anchor}`, label: categoryInfo[category].label }));
  return [...categoryLinks, ...bigSize, { href: "/#offer", label: "العرض" }, ...bundles];
}

export function BrandWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`wordmark ${className}`} dir="ltr">
      <span className="wordmark-name"><span className="wordmark-script">Blue</span> <span className="wordmark-serif">Mood</span></span>
      <span className="wordmark-tag">FASHION &amp; MORE</span>
    </span>
  );
}

export function AnnouncementBar() {
  const running = useOfferIsRunning();
  return (
    <Link href="/#offer" className="announcement">
      <span>❄ عرض الشتاء: ٤ قطع بـ {formatEGP(offerPrice())}</span>
      {running && <OfferCountdown variant="bar" />}
      <ArrowLeft size={14} aria-hidden="true" />
    </Link>
  );
}

export function SiteHeader() {
  const cart = useCart();
  const count = cartPieceCount(cart);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <>
      <header className="site-header">
        <div className="header-row container">
          <button
            type="button"
            className="icon-btn menu-btn"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={menuOpen ? "إغلاق القائمة" : "فتح القائمة"}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>

          <Link href="/" className="brand" aria-label="Blue Mood — الرئيسية" onClick={() => setMenuOpen(false)}>
            <Image src="/images/blue-mood-logo-badge.png" alt="" width={64} height={64} className="brand-badge" preload />
            <BrandWordmark />
          </Link>

          <nav className="main-nav" aria-label="الأقسام">
            {navLinksNow().map((link) => <Link key={link.href} href={link.href}>{link.label}</Link>)}
            <Link href="/#faq">أسئلة شائعة</Link>
          </nav>

          <Link href="/checkout" className="cart-btn" aria-label={`السلة، ${piecesLabel(count)}`}>
            <ShoppingBag size={21} />
            {count > 0 && <span className="cart-count">{count}</span>}
          </Link>
        </div>

        {menuOpen && (
          <nav className="mobile-nav container" aria-label="الأقسام">
            {navLinksNow().map((link) => (
              <Link key={link.href} href={link.href} onClick={() => setMenuOpen(false)}>
                {link.label} <ArrowLeft size={16} aria-hidden="true" />
              </Link>
            ))}
          </nav>
        )}
      </header>
      {/* Outside the header: its blur would pin a fixed child to the header instead of the screen. */}
      <WhatsAppFloat />
    </>
  );
}

/** Floating checkout shortcut shown whenever the cart has something in it. */
export function CartBar() {
  const cart = useCart();
  const count = cartPieceCount(cart);
  const resolved = resolveCart(cart);
  if (count === 0 || "error" in resolved) return null;

  return (
    <div className="cart-bar" role="region" aria-label="ملخص السلة">
      <div className="container cart-bar-inner">
        <div className="cart-bar-info">
          <span>{piecesLabel(count)} في السلة</span>
          <strong>{formatEGP(resolved.cart.subtotal)}</strong>
        </div>
        <Link href="/checkout" className="btn btn-primary">إتمام الطلب <ArrowLeft size={18} /></Link>
      </div>
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-grid">
        <div>
          <div className="footer-brand">
            <Image src="/images/blue-mood-logo-badge.png" alt="شعار Blue Mood" width={96} height={96} />
            <BrandWordmark className="wordmark-light" />
          </div>
          <p>بلانكيت، بيجامات، أرواب وعبايات — شحن لكل المحافظات، المعاينة متاحة، والطلب بيتأكد على واتساب.</p>
          <a className="footer-contact" href={createWhatsAppUrl("أهلاً Blue Mood، عندي سؤال 🤍")} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={18} aria-hidden="true" /> واتساب: <bdi dir="ltr">0{blueMoodWhatsAppNumber.slice(2)}</bdi>
          </a>
        </div>
        <nav aria-label="روابط الأقسام">
          {navLinksNow().map((link) => <Link key={link.href} href={link.href}>{link.label}</Link>)}
          <Link href="/#faq">أسئلة شائعة</Link>
        </nav>
      </div>
      <div className="container footer-bottom">© {new Date().getFullYear()} Blue Mood · Fashion & More</div>
    </footer>
  );
}
