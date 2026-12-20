import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { StoreDashboard } from "@/components/platform/store-dashboard";
import { accentStyle, currentAccess, currentStore } from "@/lib/platform/page-context";
import { shopCan } from "@/lib/platform/shop-access";
import { cairoMonthStart, planNotice, storeLimits } from "@/lib/platform/plan-limits";
import { loadStoreFeatures } from "@/lib/platform/store-features";
import { countOrders } from "@/lib/shop-orders-store";
import { storeTexts } from "@/messages/ar";

export const metadata: Metadata = { title: storeTexts.dashboardTitle };

/** Dashboard home of a store other than Blue Mood. Checked here on the server, not only in the proxy. */
export default async function StoreAdminPage() {
  const store = await currentStore();
  const access = await currentAccess(store);
  if (!access) redirect("/admin/login");
  const [features, limits] = await Promise.all([loadStoreFeatures(store.id), storeLimits(store.id)]);
  // Near or at the plan's orders a month: the owner sees it on the dashboard (customers are turned away at the limit).
  const monthOrders = limits ? await countOrders(store.id, cairoMonthStart()).catch(() => null) : null;
  const notice = monthOrders ? planNotice(monthOrders.since, limits) : null;
  return (
    <div style={accentStyle(store)}>
      <StoreDashboard
        storeName={store.name}
        userName={access.name}
        role={access.role}
        impersonating={access.impersonatedBy !== null}
        features={features}
        notice={notice}
        can={{ orders: shopCan(access, "orders"), catalog: shopCan(access, "catalog"), marketing: shopCan(access, "marketing"), money: shopCan(access, "money"), team: shopCan(access, "team"), settings: shopCan(access, "settings") }}
      />
    </div>
  );
}
