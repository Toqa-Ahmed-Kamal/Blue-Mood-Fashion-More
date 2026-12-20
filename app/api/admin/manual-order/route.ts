import { requireDashboardAccess } from "@/lib/admin-users";

export const runtime = "nodejs";

/** The checkout asks: may this browser place a manual order ("أوردر يدوي")? Signed in with the orders section. */
export async function GET(request: Request) {
  const access = await requireDashboardAccess(request, ["orders"]);
  if (access instanceof Response) return access;
  return Response.json({ success: true, allowed: true, name: access.name }, { headers: { "Cache-Control": "no-store" } });
}
