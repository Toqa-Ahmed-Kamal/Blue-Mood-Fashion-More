import { addTeamMemberFromPanel, storeTeamFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

type Context = { params: Promise<{ storeId: string }> };

/** Super admin: the store's team (owners included) and the seats its plan allows. */
export async function GET(request: Request, context: Context) {
  const admin = await requirePlatformAdmin(request);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await storeTeamFromPanel(storeId));
}

/** Super admin: adds someone to the store ({ name, email, role: owner | admin | staff }). */
export async function POST(request: Request, context: Context) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  const { storeId } = await context.params;
  return reply(await addTeamMemberFromPanel(storeId, await readBody(request), { userId: admin.userId }));
}
