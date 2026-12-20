import { storeNumbersFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: each store's orders and sales of the last 30 days, all its orders and its products. */
export async function GET(request: Request) {
  const admin = await requirePlatformAdmin(request);
  if (admin instanceof Response) return admin;
  return reply(await storeNumbersFromPanel());
}
