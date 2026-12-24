import type { Metadata, Viewport } from "next";
import { Cairo, El_Messiri, Great_Vibes, Playfair_Display } from "next/font/google";
import Script from "next/script";

import { AttributionCapture } from "@/components/attribution-capture";
import { MetaPixelPageView } from "@/components/meta-pixel-page-view";
import { BM_DEFAULT_PIXEL_ID, activePixelId } from "@/lib/meta-pixel-setting";
import { loadSavedPixelIdForPage } from "@/lib/meta-pixel-store";
import { offerPrice } from "@/lib/site-data";
import { BM_STORE_ID } from "@/lib/store-keys";
import "../globals.css";

const cairo = Cairo({
  variable: "--font-cairo",
  subsets: ["arabic", "latin"],
});

const messiri = El_Messiri({
  variable: "--font-messiri",
  subsets: ["arabic", "latin"],
});

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
});

const greatVibes = Great_Vibes({
  variable: "--font-script",
  subsets: ["latin"],
  weight: "400",
});

// The offer's price comes from the price steps in lib/site-data, so Google and shared links show today's price.
export function generateMetadata(): Metadata {
  const description = `Blue Mood — عبايات قطيفة، أرواب فرو، بيجامات شتوي وبلانكيت. عرض الشتاء ٤ قطع بـ ${offerPrice().toLocaleString("ar-EG", { useGrouping: false })} جنيه، شحن لكل المحافظات والمعاينة متاحة، والطلب بيتأكد على واتساب.`;
  return {
    title: "Blue Mood | عبايات، أرواب، بيجامات وبلانكيت",
    description,
    openGraph: { title: "Blue Mood", description, siteName: "Blue Mood", locale: "ar_EG", type: "website", images: [{ url: "/images/blue-mood-logo-badge.png", alt: "شعار Blue Mood" }] },
  };
}

export const viewport: Viewport = {
  themeColor: "#fbf6f1",
};

// Meta Pixel base code. The __bmPixelInit flag makes init + the first PageView run once per page load.
// The private /admin pages never load the Pixel. The ID is digits only (checked), so it can't break the script.
const metaPixelBaseCode = (metaPixelId: string) => `
if (!window.location.pathname.startsWith('/admin')) {
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;
n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,
document,'script','https://connect.facebook.net/en_US/fbevents.js');
if (!window.__bmPixelInit) {
  window.__bmPixelInit = true;
  fbq('init', ${JSON.stringify(metaPixelId)});
  fbq('track', 'PageView');
  window.__bmPixelLastPath = window.location.pathname;
}
}`;

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // The pixel set from the dashboard ("بكسل فيسبوك"), else Blue Mood's default one (lib/meta-pixel-setting).
  const metaPixelId = activePixelId(await loadSavedPixelIdForPage(BM_STORE_ID), BM_DEFAULT_PIXEL_ID);
  return (
    <html lang="ar" dir="rtl" className={`${cairo.variable} ${messiri.variable} ${playfair.variable} ${greatVibes.variable}`}>
      <body>
        {children}
        <AttributionCapture />
        {metaPixelId && (
          <>
            <Script id="meta-pixel-base" strategy="afterInteractive">{metaPixelBaseCode(metaPixelId)}</Script>
            <noscript>
              {/* eslint-disable-next-line @next/next/no-img-element -- Meta's no-JS tracking pixel must be a plain img */}
              <img height="1" width="1" style={{ display: "none" }} alt="" src={`https://www.facebook.com/tr?id=${metaPixelId}&ev=PageView&noscript=1`} />
            </noscript>
            <MetaPixelPageView />
          </>
        )}
      </body>
    </html>
  );
}
