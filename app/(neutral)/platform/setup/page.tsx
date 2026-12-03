import type { Metadata } from "next";
import Link from "next/link";

import { PlatformSetupForm } from "@/components/platform/platform-setup-form";
import { getDb, isPlatformDbConfigured } from "@/lib/db/client";
import { platformAdminExists, setupKeyConfigured, setupKeyProblem, type SetupState } from "@/lib/platform/setup";
import { fillText, platformTexts } from "@/messages/ar";

export const metadata: Metadata = { title: platformTexts.setup.title };
export const dynamic = "force-dynamic";

async function setupState(): Promise<SetupState> {
  if (!isPlatformDbConfigured()) return "no_database";
  try {
    if (await platformAdminExists(getDb())) return "done";
  } catch (error) {
    // Unreachable database: the form still shows, and the API reports the failure if it persists.
    console.error("[platform] setup check failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
  }
  return setupKeyConfigured() ? "ready" : "no_key";
}

/** One-time platform setup from the browser. Served only on PLATFORM_HOSTS (proxy.ts answers 404 elsewhere). */
export default async function PlatformSetupPage() {
  const state = await setupState();
  const keyProblem = state === "no_key" ? setupKeyProblem() : null;
  const t = platformTexts.setup;
  return (
    <main className="neutral-page">
      {state === "ready" ? (
        <PlatformSetupForm />
      ) : (
        <section className="neutral-card neutral-form">
          <h1>{t.title}</h1>
          <p>{state === "done" ? t.done : state === "no_key" ? (keyProblem?.problem === "too_short" ? t.keyTooShort : t.noKey) : t.noDatabase}</p>
          {state === "no_key" && keyProblem && (
            <div className="neutral-muted">
              <p>{t.checkTitle}</p>
              <ul>
                <li>
                  <bdi>{fillText(t.runningOn, { env: keyProblem.environment })}</bdi>
                </li>
                {keyProblem.environment !== "production" && <li>{t.notProduction}</li>}
                {keyProblem.similarNames.length > 0 && (
                  <li>
                    <bdi>{fillText(t.similarFound, { names: keyProblem.similarNames.join("، ") })}</bdi>
                  </li>
                )}
                <li>{t.redeployHint}</li>
              </ul>
            </div>
          )}
          {state === "done" && (
            <Link className="neutral-button" href="/platform/login">
              {t.goToLogin}
            </Link>
          )}
        </section>
      )}
    </main>
  );
}
