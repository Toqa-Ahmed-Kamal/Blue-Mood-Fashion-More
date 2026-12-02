import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { deleteCourierTransfer } from "@/lib/couriers-store";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/** Deletes a transfer: exactly its shares come off the orders' "collected", nothing else changes. */
export async function DELETE(request: Request, context: { params: Promise<{ transferId: string }> }) {
  const denied = await dashboardDenied(request, ["money"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const { transferId } = await context.params;
  if (!UUID.test(transferId)) return json(404, { success: false, error: { code: "NOT_FOUND", message: "التحويل مش موجود." } });
  try {
    return (await deleteCourierTransfer(storeOf(request), transferId)) ? json(200, { success: true }) : json(404, { success: false, error: { code: "NOT_FOUND", message: "التحويل مش موجود." } });
  } catch (error) {
    console.error("[admin] courier transfer delete failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
