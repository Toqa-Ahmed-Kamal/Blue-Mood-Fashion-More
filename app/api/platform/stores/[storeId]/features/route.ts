import { storeFeaturesFromPanel, updateStoreFeaturesFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: which features this store may use. */
export async function GET(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await storeFeaturesFromPanel(storeId));
}

/** Super admin: turn features on or off for this store ({ features: { shipping: false } }). */
export async function PUT(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await updateStoreFeaturesFromPanel(storeId, await readBody(request), { userId: admin.userId }));
}
