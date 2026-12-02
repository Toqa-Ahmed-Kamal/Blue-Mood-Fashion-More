import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { saveCompanyCharge } from "@/lib/couriers-store";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";
import { sanitizeCompanyCharge } from "@/lib/shipment";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Money a shipping company kept that belongs to no single order (a fee, a pickup, a fine).
 * Body: { company, kind, amount, date: YYYY-MM-DD, note? }. Comes off what the company owes and off the net profit.
 */
export async function POST(request: Request) {
  const denied = await dashboardDenied(request, ["money"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const charge = sanitizeCompanyCharge(body, crypto.randomUUID(), new Date());
  if ("error" in charge) return json(400, { success: false, error: { code: "INVALID_CHARGE", message: charge.error } });
  try {
    const saved = await saveCompanyCharge(storeOf(request), charge);
    return saved ? json(200, { success: true, charge: saved }) : json(502, { success: false, error: { code: "NOT_PERSISTED", message: "تعذر تأكيد الحفظ. يرجى المحاولة مرة أخرى." } });
  } catch (error) {
    console.error("[admin] company charge save failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
