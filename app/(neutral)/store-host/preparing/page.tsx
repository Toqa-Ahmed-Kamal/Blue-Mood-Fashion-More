import type { Metadata } from "next";

import { NeutralMessage } from "@/components/platform/neutral-message";
import { storeTexts } from "@/messages/ar";

export const metadata: Metadata = { title: storeTexts.preparingTitle };

/** Public pages of a store other than Blue Mood (static; reached only through the proxy's rewrite). */
export default function StorePreparingPage() {
  return <NeutralMessage title={storeTexts.preparingTitle} body={storeTexts.preparingBody} />;
}
