import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { deleteCompanyCharge, loadCourierLedger } from "@/lib/couriers-store";
import { RedisUnavailableError } from "@/lib/redis";
import { closedChargeIds } from "@/lib/shipment";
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
    // Closed by a transfer: deleting it alone would leave that transfer short; the transfer goes first.
    if (closedChargeIds((await loadCourierLedger(storeOf(request))).transfers).has(chargeId)) return json(409, { success: false, error: { code: "CHARGE_CLOSED", message: "المصاريف دي اتخصمت في تحويل. امسحي التحويل الأول." } });
    return (await deleteCompanyCharge(storeOf(request), chargeId)) ? json(200, { success: true }) : json(404, { success: false, error: { code: "NOT_FOUND", message: "المصاريف دي مش موجودة." } });
  } catch (error) {
    console.error("[admin] company charge delete failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
