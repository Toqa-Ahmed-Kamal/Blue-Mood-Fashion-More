import { changeTeamMemberFromPanel, memberPasswordLinkFromPanel, removeTeamMemberFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

type Context = { params: Promise<{ storeId: string; userId: string }> };

/** Super admin: changes the member's role ({ role: owner | admin | staff }). The last owner stays an owner. */
export async function PATCH(request: Request, context: Context) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId, userId } = await context.params;
  return reply(await changeTeamMemberFromPanel(storeId, userId, await readBody(request), { userId: admin.userId }));
}

/** Super admin: takes the member off the store (their account stays). The last owner can't be removed. */
export async function DELETE(request: Request, context: Context) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId, userId } = await context.params;
  return reply(await removeTeamMemberFromPanel(storeId, userId, { userId: admin.userId }));
}

/** Super admin: a new one-time set-password link for this member, on the store's address. */
export async function POST(request: Request, context: Context) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId, userId } = await context.params;
  return reply(await memberPasswordLinkFromPanel(storeId, userId, { userId: admin.userId }));
}
