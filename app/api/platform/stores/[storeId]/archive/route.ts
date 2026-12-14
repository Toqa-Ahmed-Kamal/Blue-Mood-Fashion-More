import { archiveStoreFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: archive a store ({ archived: true }, which suspends it) or bring it back ({ archived: false }). */
export async function POST(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await archiveStoreFromPanel(storeId, await readBody(request), { userId: admin.userId }));
}
