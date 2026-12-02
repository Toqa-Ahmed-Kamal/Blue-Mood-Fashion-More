import { PlatformError } from "@/lib/platform/errors";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { getRepos } from "@/lib/repos";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Super admin → "enter as owner": a one-minute, one-time link on the store's own host. The token is created and
 * audited here; it becomes a one-hour owner session only on that store's host (app/api/auth/impersonate).
 */
export async function POST(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  try {
    const store = await getRepos().stores.getById(storeId);
    if (!store) return json(404, { success: false, error: { code: "STORE_NOT_FOUND" } });
    const host = store.hosts[0];
    if (!host) return json(409, { success: false, error: { code: "NO_HOST" } });
    const token = await getRepos().tokens.createImpersonationToken(admin.userId, store.id);
    return json(200, { success: true, url: `https://${host}/api/auth/impersonate?token=${encodeURIComponent(token)}`, expiresInSeconds: 60 });
  } catch (error) {
    if (error instanceof PlatformError) return json(400, { success: false, error: { code: error.code } });
    return json(502, { success: false, error: { code: "DATABASE_UNAVAILABLE" } });
  }
}
