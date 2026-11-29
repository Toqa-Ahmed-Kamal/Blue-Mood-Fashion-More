import type { Metadata } from "next";

import { SetPasswordForm } from "@/components/platform/set-password-form";
import { accentStyle, currentStore } from "@/lib/platform/page-context";
import { storeTexts } from "@/messages/ar";

export const metadata: Metadata = { title: storeTexts.setPasswordTitle, referrer: "no-referrer" };

/** Set / reset password from a one-time link (/admin/set-password?token=…). The token is checked on submit. */
export default async function SetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const store = await currentStore();
  const { token } = await searchParams;
  return (
    <main className="neutral-page" style={accentStyle(store)}>
      <SetPasswordForm token={typeof token === "string" ? token : ""} storeName={store.name} />
    </main>
  );
}
