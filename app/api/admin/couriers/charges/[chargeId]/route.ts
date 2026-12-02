import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { deleteCompanyCharge } from "@/lib/couriers-store";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export async function DELETE(request: Request, context: { params: Promise<{ chargeId: string }> }) {
  const denied = await dashboardDenied(request, ["money"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const { chargeId } = await context.params;
  if (!UUID.test(chargeId)) return json(404, { success: false, error: { code: "NOT_FOUND", message: "المصاريف دي مش موجودة." } });
  try {
    return (await deleteCompanyCharge(storeOf(request), chargeId)) ? json(200, { success: true }) : json(404, { success: false, error: { code: "NOT_FOUND", message: "المصاريف دي مش موجودة." } });
  } catch (error) {
    console.error("[admin] company charge delete failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
