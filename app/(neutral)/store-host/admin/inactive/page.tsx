import type { Metadata } from "next";

import { NeutralMessage } from "@/components/platform/neutral-message";
import { storeTexts } from "@/messages/ar";

export const metadata: Metadata = { title: storeTexts.subscriptionInactiveTitle };

/** The dashboard of a suspended or expired store: this notice instead of the screens (APIs refuse too). */
export default function SubscriptionInactivePage() {
  return <NeutralMessage title={storeTexts.subscriptionInactiveTitle} body={storeTexts.subscriptionInactive} />;
}
