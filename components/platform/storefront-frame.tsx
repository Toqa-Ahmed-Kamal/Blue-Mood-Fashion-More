import Link from "next/link";

import { accentStyle } from "@/lib/platform/page-context";
import type { Storefront } from "@/lib/platform/shop-page";
import { shopImagePath } from "@/lib/shop";
import { whatsappLink } from "@/lib/shop-orders";

import { CartButton } from "./storefront";
import { StoreTracking } from "./store-tracking";

/** Header (logo, name, cart) and footer (about, contact, policy) around every page of a store's shop. */
export function StorefrontFrame({ data, children }: { data: Storefront; children: React.ReactNode }) {
  const { store, shop } = data;
  const { settings } = shop;
  const wa = settings.whatsapp ? whatsappLink(settings.whatsapp, "") : null;
  const links = [
    { href: wa, label: "واتساب" },
    { href: settings.instagram || null, label: "إنستجرام" },
    { href: settings.facebook || null, label: "فيسبوك" },
    { href: settings.tiktok || null, label: "تيك توك" },
  ].filter((link): link is { href: string; label: string } => Boolean(link.href));
  return (
    <div className="sf" style={accentStyle(store)}>
      <header className="sf-header">
        <Link href="/" className="sf-brand">
          {settings.logoImageId && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shopImagePath(settings.logoImageId)} alt="" />
          )}
          <span>{store.name}</span>
        </Link>
        <CartButton />
      </header>
      <main className="sf-main">{children}</main>
      <footer className="sf-footer">
        <div>
          <strong>{store.name}</strong>
          {settings.about && <p className="sf-pre">{settings.about}</p>}
        </div>
        {(links.length > 0 || settings.phone) && (
          <div>
            <strong>التواصل</strong>
            <ul>
              {settings.phone && <li><a href={`tel:${settings.phone}`} dir="ltr">{settings.phone}</a></li>}
              {links.map((link) => <li key={link.label}><a href={link.href} target="_blank" rel="noopener noreferrer">{link.label}</a></li>)}
            </ul>
          </div>
        )}
        {settings.policy && (
          <details>
            <summary>سياسة الاستبدال والاسترجاع</summary>
            <p className="sf-pre">{settings.policy}</p>
          </details>
        )}
      </footer>
      {data.features.stats && <StoreTracking pixelId={settings.metaPixelId ?? ""} />}
    </div>
  );
}
