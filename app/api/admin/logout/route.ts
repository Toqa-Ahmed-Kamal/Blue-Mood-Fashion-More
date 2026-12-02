import { cookies } from "next/headers";

import { ADMIN_COOKIE, adminCookieOptions, isSameOrigin } from "@/lib/admin-auth";
import { USER_COOKIE, userCookieOptions } from "@/lib/admin-users";
import { deleteSession, readSession, STORE_SESSION_COOKIE, sessionCookieOptions } from "@/lib/platform/sessions";
import { getRepos } from "@/lib/repos";

/** Signs out of this store: every login cookie is cleared and the e-mail session is deleted from Redis. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return Response.json({ success: false }, { status: 403 });
  const jar = await cookies();
  const token = jar.get(STORE_SESSION_COOKIE)?.value;
  // The end of a super admin's "enter as owner" session is audited like its start.
  const session = await readSession(token).catch(() => null);
  if (session?.kind === "store" && session.impersonatorUserId) {
    await getRepos().audit.record({ userId: session.impersonatorUserId }, "store.impersonation_end", session.storeId, null).catch(() => undefined);
  }
  await deleteSession(token).catch(() => undefined);
  jar.set(ADMIN_COOKIE, "", { ...adminCookieOptions, maxAge: 0 });
  jar.set(USER_COOKIE, "", { ...userCookieOptions, maxAge: 0 });
  jar.set(STORE_SESSION_COOKIE, "", sessionCookieOptions(0));
  return Response.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
}
