import { createStoreFromPanel, listStores } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: every store (except Blue Mood) and the plans. */
export async function GET(request: Request) {
  const admin = await requirePlatformAdmin(request);
  if (admin instanceof Response) return admin;
  return reply(await listStores(new URL(request.url).searchParams.get("search") ?? undefined));
}

/** Super admin: a new store with its address and owner. */
export async function POST(request: Request) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  return reply(await createStoreFromPanel(await readBody(request), { userId: admin.userId }));
}
