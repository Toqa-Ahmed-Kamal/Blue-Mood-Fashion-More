// Super admin (is_platform_admin) checks for /platform and /api/platform. Always on the server: the host must be a
// platform host, the session a platform session, the user still active and still a platform admin.
import { isSameOrigin } from "../admin-auth.ts";
import { normalizeHost, platformHosts } from "./config.ts";
import { PLATFORM_SESSION_COOKIE, readSession } from "./sessions.ts";
import { getUserState } from "./store-directory.ts";

const noStore = { "Cache-Control": "no-store" };
const fail = (status: number, code: string) => Response.json({ success: false, error: { code } }, { status, headers: noStore });

function cookieValue(cookieHeader: string, name: string) {
  const match = cookieHeader.split(/;\s*/).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

export const isPlatformHost = (host: string | null) => platformHosts().platformHosts.has(normalizeHost(host));

/** The platform admin's user ID, or the response to send. `write` also requires a same-origin request. */
export async function requirePlatformAdmin(request: Request, write = false): Promise<{ userId: string } | Response> {
  if (!isPlatformHost(request.headers.get("host"))) return fail(404, "NOT_FOUND");
  if (write && !isSameOrigin(request)) return fail(403, "FORBIDDEN");
  try {
    const session = await readSession(cookieValue(request.headers.get("cookie") ?? "", PLATFORM_SESSION_COOKIE));
    if (!session || session.kind !== "platform") return fail(401, "UNAUTHORIZED");
    const user = await getUserState(session.userId);
    if (!user?.active || !user.isPlatformAdmin) return fail(401, "UNAUTHORIZED");
    return { userId: session.userId };
  } catch {
    return fail(502, "STORAGE_UNAVAILABLE");
  }
}
