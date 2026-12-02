import { cookies } from "next/headers";

import { ADMIN_COOKIE, adminCookieOptions } from "@/lib/admin-auth";
import { USER_COOKIE, userCookieOptions } from "@/lib/admin-users";
import { PlatformError } from "@/lib/platform/errors";
import { createSession, IMPERSONATION_SESSION_SECONDS, sessionCookieOptions, STORE_SESSION_COOKIE } from "@/lib/platform/sessions";
import { getUserState } from "@/lib/platform/store-directory";
import { storeIdFromRequest } from "@/lib/platform/store-header";
import { getRepos } from "@/lib/repos";
import { storeTexts } from "@/messages/ar";

export const runtime = "nodejs";

const page = (status: number, text: string) =>
  new Response(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="robots" content="noindex"><title>${text}</title><p style="font-family:system-ui;text-align:center;margin-top:20vh">${text}</p></html>`, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });

/**
 * "Enter as owner": exchanges a one-minute, one-time token (made by a super admin) for a one-hour owner session
 * on THIS store's host. A token made for another store is refused. Start is in the audit log.
 */
export async function GET(request: Request) {
  const storeId = storeIdFromRequest(request);
  if (!storeId) return page(404, storeTexts.notFoundTitle);
  const token = new URL(request.url).searchParams.get("token") ?? "";
  try {
    const { actorUserId, storeId: tokenStore } = await getRepos().tokens.redeemImpersonationToken(token);
    const admin = await getUserState(actorUserId);
    if (tokenStore !== storeId || !admin?.active || !admin.isPlatformAdmin) return page(403, storeTexts.impersonationFailed);
    const session = await createSession({ kind: "store", userId: actorUserId, storeId, impersonatorUserId: actorUserId }, IMPERSONATION_SESSION_SECONDS);
    const jar = await cookies();
    jar.set(ADMIN_COOKIE, "", { ...adminCookieOptions, maxAge: 0 });
    jar.set(USER_COOKIE, "", { ...userCookieOptions, maxAge: 0 });
    jar.set(STORE_SESSION_COOKIE, session, sessionCookieOptions(IMPERSONATION_SESSION_SECONDS));
    console.warn("[auth] super admin entered a store as owner", { storeId, actorUserId });
    return new Response(null, { status: 303, headers: { Location: "/admin", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (error) {
    if (error instanceof PlatformError) return page(410, storeTexts.impersonationFailed);
    console.error("[auth] impersonation failed", { reason: error instanceof Error ? error.message : "UNEXPECTED" });
    return page(502, storeTexts.serviceUnavailable);
  }
}
