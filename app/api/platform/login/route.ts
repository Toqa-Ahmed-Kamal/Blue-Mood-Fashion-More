import { cookies } from "next/headers";

import { isSameOrigin } from "@/lib/admin-auth";
import { clientIp, hashIp } from "@/lib/analytics-store";
import { isPlatformDbConfigured } from "@/lib/db/client";
import { isPlatformHost } from "@/lib/platform/platform-auth";
import { dummyPasswordHash, verifyPlatformPassword } from "@/lib/platform/passwords";
import * as emailLimit from "@/lib/platform/rate-limit";
import { createSession, PLATFORM_SESSION_COOKIE, PLATFORM_SESSION_SECONDS, sessionCookieOptions } from "@/lib/platform/sessions";
import { emailSchema } from "@/lib/platform/validation";
import { getRepos } from "@/lib/repos";
import { fillText, storeTexts } from "@/messages/ar";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Super admin login: platform host only, active user with is_platform_admin. Same lockout as store logins.
 * Unlike store logins it says which part is wrong (unknown e-mail / wrong password), as the owner asked;
 * the lockout above still limits guessing.
 */
export async function POST(request: Request) {
  if (!isPlatformHost(request.headers.get("host"))) return json(404, { success: false, error: { code: "NOT_FOUND" } });
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  if (!isPlatformDbConfigured()) return json(503, { success: false, error: { code: "NOT_CONFIGURED", message: storeTexts.serviceUnavailable } });
  let rawEmail = "";
  let password = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    rawEmail = typeof body?.email === "string" ? body.email : "";
    password = typeof body?.password === "string" ? body.password : "";
  } catch {
    // Treated as wrong credentials.
  }
  const parsed = emailSchema.safeParse(rawEmail);
  const email = parsed.success ? parsed.data : rawEmail.trim().toLowerCase().slice(0, 254);
  const ipHash = hashIp(clientIp(request));
  try {
    const lockedFor = await emailLimit.loginLockedFor(email, ipHash);
    if (lockedFor > 0) return json(429, { success: false, error: { code: "TOO_MANY_ATTEMPTS", message: fillText(storeTexts.lockedOut, { minutes: Math.ceil(lockedFor / 60) }) } });
    const auth = parsed.success ? await getRepos().users.getAuthByEmail(email) : null;
    const ok = await verifyPlatformPassword(password, auth?.passwordHash ?? dummyPasswordHash());
    if (!auth || !ok || auth.user.status !== "active" || !auth.user.isPlatformAdmin) {
      await emailLimit.recordLoginFailure(email, ipHash);
      if (!auth || !auth.user.isPlatformAdmin) return json(401, { success: false, error: { code: "UNKNOWN_EMAIL", message: storeTexts.unknownPlatformEmail } });
      if (!ok) return json(401, { success: false, error: { code: "WRONG_PASSWORD", message: storeTexts.wrongPlatformPassword } });
      return json(401, { success: false, error: { code: "USER_DISABLED", message: storeTexts.platformUserDisabled } });
    }
    await emailLimit.clearLoginFailures(email, ipHash);
    const token = await createSession({ kind: "platform", userId: auth.user.id }, PLATFORM_SESSION_SECONDS);
    await getRepos().users.recordLogin(auth.user.id).catch(() => undefined);
    (await cookies()).set(PLATFORM_SESSION_COOKIE, token, sessionCookieOptions(PLATFORM_SESSION_SECONDS));
    return json(200, { success: true });
  } catch (error) {
    console.error("[platform] login failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: storeTexts.serviceUnavailable } });
  }
}
