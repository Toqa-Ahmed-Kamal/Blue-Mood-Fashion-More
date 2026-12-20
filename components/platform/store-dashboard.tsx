"use client";

import { useRouter } from "next/navigation";

import { fillText, storeTexts } from "@/messages/ar";

import type { StoreFeatures } from "@/lib/platform/store-feature-list";

import { ShopAdmin } from "./shop-admin";

type Props = {
  storeName: string;
  userName: string;
  role: "owner" | "admin" | "staff" | null;
  impersonating: boolean;
  can: { orders: boolean; catalog: boolean; marketing: boolean; money: boolean; team: boolean; settings: boolean };
  features?: StoreFeatures;
  /** The plan's orders a month nearly or fully used. */
  notice?: string | null;
};

/** The dashboard of a store other than Blue Mood: products, sections and settings. Shows the impersonation banner. */
export function StoreDashboard({ storeName, userName, role, impersonating, can, features, notice }: Props) {
  const router = useRouter();
  async function signOut() {
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/admin/login");
    router.refresh();
  }
  return (
    <>
      {impersonating && (
        <div className="neutral-banner" role="status">
          <span>{fillText(storeTexts.impersonationBanner, { name: userName })}</span>
          <button type="button" className="neutral-link" onClick={signOut}>{storeTexts.endImpersonation}</button>
        </div>
      )}
      <main className="platform-page shop-page">
        <header className="platform-header">
          <div>
            <p className="neutral-kicker">{storeName}</p>
            <h1>{storeTexts.dashboardTitle}</h1>
            <p className="neutral-muted">
              {fillText(storeTexts.signedInAs, { name: userName })}
              {role && ` · ${storeTexts.roles[role]}`}
            </p>
          </div>
          <button type="button" className="platform-secondary" onClick={signOut}>{storeTexts.signOut}</button>
        </header>
        {notice && <p className="platform-plan-notice" role="status">{notice}</p>}
        <ShopAdmin can={can} storeName={storeName} features={features} />
      </main>
    </>
  );
}
