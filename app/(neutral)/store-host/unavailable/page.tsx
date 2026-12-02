import type { Metadata } from "next";

import { NeutralMessage } from "@/components/platform/neutral-message";
import { storeTexts } from "@/messages/ar";

export const metadata: Metadata = { title: storeTexts.unavailableTitle };

/** Public pages of a suspended or expired store (static; reached only through the proxy's rewrite). */
export default function StoreUnavailablePage() {
  return <NeutralMessage title={storeTexts.unavailableTitle} body={storeTexts.unavailableBody} />;
}
