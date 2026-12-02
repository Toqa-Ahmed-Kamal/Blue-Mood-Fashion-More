import { addHostFromPanel, removeHostFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: link another address to the store. */
export async function POST(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await addHostFromPanel(storeId, await readBody(request), { userId: admin.userId }));
}

/** Super admin: unlink an address (it stops opening the store at once). */
export async function DELETE(request: Request, context: { params: Promise<{ storeId: string }> }) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await removeHostFromPanel(storeId, await readBody(request), { userId: admin.userId }));
}
