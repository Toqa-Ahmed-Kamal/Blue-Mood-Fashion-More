import { updateStoreFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: status, plan, dates, colour, name, or "renew N days". */
export async function PATCH(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await updateStoreFromPanel(storeId, await readBody(request), { userId: admin.userId }));
}
