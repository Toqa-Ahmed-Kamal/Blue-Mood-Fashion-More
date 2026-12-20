import { plansFromPanel, savePlanFromPanel } from "@/lib/platform/admin-api";
import { requirePlatformAdmin } from "@/lib/platform/platform-auth";
import { readBody, reply } from "@/lib/platform/api-reply";

export const runtime = "nodejs";

/** Super admin: every plan with its price and limits. */
export async function GET(request: Request) {
  const admin = await requirePlatformAdmin(request);
  if (admin instanceof Response) return admin;
  return reply(await plansFromPanel());
}

/** Super admin: adds a plan or changes one ({ id, name, price, products, staff, ordersPerMonth }). */
export async function PUT(request: Request) {
  const admin = await requirePlatformAdmin(request, true);
  if (admin instanceof Response) return admin;
  return reply(await savePlanFromPanel(await readBody(request), { userId: admin.userId }));
}
