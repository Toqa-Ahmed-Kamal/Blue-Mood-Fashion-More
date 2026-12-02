import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PlatformStores } from "@/components/platform/platform-stores";
import { listStores } from "@/lib/platform/admin-api";
import { currentPlatformAdmin } from "@/lib/platform/platform-page";
import { platformErrorText, platformTexts } from "@/messages/ar";

export const metadata: Metadata = { title: platformTexts.title };

/** Super admin: every store of the platform, a new store, and each store's status, plan, dates and addresses. */
export default async function PlatformPage() {
  const admin = await currentPlatformAdmin();
  if (!admin) redirect("/platform/login");
  const result = await listStores();
  return (
    <PlatformStores
      adminName={admin.name}
      initialStores={result.ok ? result.value.stores : []}
      plans={result.ok ? result.value.plans.map((plan) => ({ id: plan.id, name: plan.name })) : []}
      loadError={result.ok ? null : platformErrorText(result.code, result.detail)}
    />
  );
}
