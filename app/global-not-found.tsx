import type { Metadata } from "next";

import { NeutralMessage } from "@/components/platform/neutral-message";
import { storeTexts } from "@/messages/ar";
import "./globals.css";

export const metadata: Metadata = { title: storeTexts.notFoundTitle, robots: { index: false, follow: false } };

/** 404 for any unmatched URL (the app has two root layouts: Blue Mood's and the neutral one). Neutral wording. */
export default function GlobalNotFound() {
  return (
    <html lang="ar" dir="rtl">
      <body className="neutral-body">
        <NeutralMessage title={storeTexts.notFoundTitle} body={storeTexts.notFoundBody} />
      </body>
    </html>
  );
}
