import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PlatformLoginForm } from "@/components/platform/platform-login-form";
import { currentPlatformAdmin } from "@/lib/platform/platform-page";
import { platformTexts } from "@/messages/ar";

export const metadata: Metadata = { title: platformTexts.loginTitle };

/** Super admin login. Served only on PLATFORM_HOSTS (proxy.ts answers 404 anywhere else). */
export default async function PlatformLoginPage() {
  if (await currentPlatformAdmin()) redirect("/platform");
  return (
    <main className="neutral-page">
      <PlatformLoginForm />
    </main>
  );
}
