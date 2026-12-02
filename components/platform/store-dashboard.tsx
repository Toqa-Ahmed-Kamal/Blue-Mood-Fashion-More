"use client";

import { useRouter } from "next/navigation";

import { fillText, storeTexts } from "@/messages/ar";

type Props = { storeName: string; userName: string; role: "owner" | "admin" | "staff" | null; impersonating: boolean };

/** The dashboard home of a store other than Blue Mood (its screens come later). Shows the impersonation banner. */
export function StoreDashboard({ storeName, userName, role, impersonating }: Props) {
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
      <main className="neutral-page">
        <section className="neutral-card">
          <p className="neutral-kicker">{storeName}</p>
          <h1>{storeTexts.dashboardTitle}</h1>
          <p>{fillText(storeTexts.signedInAs, { name: userName })}</p>
          {role && <p>{fillText(storeTexts.roleLabel, { role: storeTexts.roles[role] })}</p>}
          <p className="neutral-muted">{storeTexts.dashboardComing}</p>
          <button type="button" className="neutral-button" onClick={signOut}>{storeTexts.signOut}</button>
        </section>
      </main>
    </>
  );
}
