import { dashboardDenied } from "@/lib/admin-users";
import { loadCourierLedger } from "@/lib/couriers-store";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** The shipping companies' own ledger ("الفلوس" permission): transfers (one payment for several orders) and charges on a company. */
export async function GET(request: Request) {
  const denied = await dashboardDenied(request, ["money"]);
  if (denied) return denied;
  try {
    return json(200, { success: true, ...(await loadCourierLedger(storeOf(request))) });
  } catch (error) {
    console.error("[admin] courier ledger load failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
