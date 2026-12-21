import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { AnalyticsDashboard } from "@/components/admin/analytics-dashboard";
import { CatalogSync } from "@/components/catalog-sync";
import { loadAutoSoldOut, loadBigSize, loadCustomProducts, loadPrices, loadProductEdits, loadShippingFees, loadSoldOut, loadWasPrices } from "@/lib/custom-products-store";
import { ADMIN_COOKIE } from "@/lib/admin-auth";
import { USER_COOKIE, accessFromTokens } from "@/lib/admin-users";
import { STORE_SESSION_COOKIE } from "@/lib/platform/sessions";
import { storeIdFromHeaders } from "@/lib/platform/store-header";
import { isBm } from "@/lib/store-keys";

export const metadata: Metadata = {
  title: "Analytics | Blue Mood Admin",
  robots: { index: false, follow: false },
};

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // Checked here too, not only in proxy.ts.
  // This dashboard shows Blue Mood's catalog: any other store is sent to its own pages by the proxy, and is
  // refused here as well.
  const storeId = storeIdFromHeaders(await headers());
  if (!storeId || !isBm(storeId)) notFound();
  const jar = await cookies();
  const access = await accessFromTokens(storeId, { admin: jar.get(ADMIN_COOKIE)?.value, user: jar.get(USER_COOKIE)?.value, session: jar.get(STORE_SESSION_COOKIE)?.value }).catch(() => null);
  if (!access) redirect("/admin/login");
  // Fresh read: the admin must see a product right after adding it.
  const [products, manualOut, autoOut, bigSize, prices, wasPrices, edits, shippingFees] = await Promise.all([
    loadCustomProducts(storeId).catch(() => []),
    loadSoldOut(storeId).catch(() => []),
    loadAutoSoldOut(storeId).catch(() => []),
    loadBigSize(storeId).catch(() => []),
    loadPrices(storeId).catch(() => ({})),
    loadWasPrices(storeId).catch(() => ({})),
    loadProductEdits(storeId).catch(() => ({})),
    loadShippingFees(storeId).catch(() => ({})),
  ]);
  const soldOut = [...new Set([...manualOut, ...autoOut])];
  // Which page of the dashboard to open (?page=…, set when a sidebar item is chosen); checked against
  // what this person may open in the dashboard itself.
  const page = (await searchParams).page;
  const initialPage = typeof page === "string" ? page : undefined;
  return (
    <CatalogSync products={products} soldOut={soldOut} prices={prices} wasPrices={wasPrices} bigSize={bigSize} edits={edits} shippingFees={shippingFees}>
      <AnalyticsDashboard access={{ owner: access.owner, name: access.name, permissions: access.permissions }} initialPage={initialPage} />
    </CatalogSync>
  );
}
