import { PlatformError } from "@/lib/platform/errors";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { getRepos } from "@/lib/repos";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Super admin → a new set-password link for the store's owner (the first one expired, was used, or got lost).
 * One-time, 48 h, on the store's own address; shown once. The owner's other open links stop working when
 * this one is used. Audited ("user.password_link").
 */
export async function POST(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  try {
    const repos = getRepos();
    const store = await repos.stores.getById(storeId);
    if (!store || store.id === "bm") return json(404, { success: false, error: { code: "STORE_NOT_FOUND" } });
    const host = store.hosts[0];
    if (!host) return json(409, { success: false, error: { code: "NO_HOST" } });
    const owner = (await repos.memberships.listForStore(store.id)).find((member) => member.role === "owner");
    if (!owner) return json(409, { success: false, error: { code: "NO_OWNER" } });
    const token = await repos.tokens.createPasswordToken(owner.userId, "reset_password", { userId: admin.userId });
    return json(200, { success: true, url: `https://${host}/admin/set-password?token=${encodeURIComponent(token)}`, owner: { name: owner.name, email: owner.email } });
  } catch (error) {
    if (error instanceof PlatformError) return json(400, { success: false, error: { code: error.code } });
    return json(502, { success: false, error: { code: "DATABASE_UNAVAILABLE" } });
  }
}
