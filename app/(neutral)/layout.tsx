import type { Metadata } from "next";
import { Cairo } from "next/font/google";

import { storeTexts } from "@/messages/ar";
import "../globals.css";

const cairo = Cairo({ variable: "--font-cairo", subsets: ["arabic", "latin"] });

// The root layout of every page that is not Blue Mood's own: other stores' pages and the platform.
// Nothing of Blue Mood here: no name, no icons, no Blue Mood pixel or visit tracking (a store's shop loads only its
// own pixel and counts its own visits: components/platform/store-tracking.tsx).
export const metadata: Metadata = {
  title: storeTexts.dashboardTitle,
  robots: { index: false, follow: false },
};

export default function NeutralLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={cairo.variable}>
      <body className="neutral-body">{children}</body>
    </html>
  );
}
