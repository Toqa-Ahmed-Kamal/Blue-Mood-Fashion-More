import { isSameOrigin } from "@/lib/admin-auth";
import { clientIp, hashIp } from "@/lib/analytics-store";
import { getDb, isPlatformDbConfigured } from "@/lib/db/client";
import { platformHosts } from "@/lib/platform/config";
import { isPlatformHost } from "@/lib/platform/platform-auth";
import * as attempts from "@/lib/platform/rate-limit";
import { runPlatformSetup, setupEnvironment, setupKeyConfigured, setupKeyMatches } from "@/lib/platform/setup";
import { fillText, platformErrorText, platformTexts, storeTexts } from "@/messages/ar";

export const runtime = "nodejs";
export const maxDuration = 60;

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, code: string, message: string) => json(status, { success: false, error: { code, message } });

/** Wrong keys share the login lockout (5 tries / 15 minutes per IP). */
const LIMIT_ID = "platform-setup";

/** One-time setup: migrations + seed + first platform admin. Closed once a platform admin exists. */
export async function POST(request: Request) {
  if (!isPlatformHost(request.headers.get("host"))) return fail(404, "NOT_FOUND", platformErrorText("NOT_FOUND"));
  if (!isSameOrigin(request)) return fail(403, "FORBIDDEN", platformErrorText("INVALID_INPUT"));
  if (!isPlatformDbConfigured()) return fail(503, "NO_DATABASE", platformTexts.setup.noDatabase);
  if (!setupKeyConfigured()) return fail(503, "NO_KEY", platformTexts.setup.noKey);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const ipHash = hashIp(clientIp(request));
  try {
    const lockedFor = await attempts.loginLockedFor(LIMIT_ID, ipHash);
    if (lockedFor > 0) return fail(429, "TOO_MANY_ATTEMPTS", fillText(storeTexts.lockedOut, { minutes: Math.ceil(lockedFor / 60) }));
    if (!setupKeyMatches(body?.key)) {
      await attempts.recordLoginFailure(LIMIT_ID, ipHash);
      return fail(401, "WRONG_KEY", platformTexts.setup.wrongKey);
    }
    const result = await runPlatformSetup(getDb(), body ?? {}, { bmHosts: [...platformHosts().bmHosts], environment: setupEnvironment() });
    if (!result.ok) {
      const message = result.code === "ALREADY_DONE" ? platformTexts.setup.done : platformErrorText(result.code, result.detail);
      return fail(result.status, result.code, message);
    }
    console.info("[platform] setup done", { actions: result.actions });
    return json(200, { success: true });
  } catch (error) {
    console.error("[platform] setup failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return fail(502, "SETUP_FAILED", platformTexts.setup.failed);
  }
}
