import type { Metadata } from "next";

import { EmailLoginForm } from "@/components/platform/email-login-form";
import { accentStyle, currentStore } from "@/lib/platform/page-context";
import { storeTexts } from "@/messages/ar";

export const metadata: Metadata = { title: storeTexts.loginTitle };

/** Login of a store's dashboard (reached through the proxy's rewrite of /admin/login). The store's name only. */
export default async function StoreLoginPage() {
  const store = await currentStore();
  return (
    <main className="neutral-page" style={accentStyle(store)}>
      <EmailLoginForm storeName={store.name} />
    </main>
  );
}
