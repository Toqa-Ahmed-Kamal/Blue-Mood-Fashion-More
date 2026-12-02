import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { mergeAllOrders } from "@/lib/all-orders";
import { loadAllOrdersForSummary } from "@/lib/analytics-store";
import { saveCourierTransferOnce } from "@/lib/couriers-store";
import { loadOldOrders } from "@/lib/old-orders-store";
import { isOrderVaultConfigured } from "@/lib/order-vault";
import { RedisUnavailableError } from "@/lib/redis";
import { sameCompany, sanitizeTransfer } from "@/lib/shipment";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

/**
 * Records one payment from a shipping company, split over the orders it pays for ("الفلوس" permission).
 * Body: { id: UUID (one per transfer window), company, amount, date: YYYY-MM-DD, note?, allocations: [{ orderId, amount }] }.
 * The shares must add up to the amount, and every order must be one of this company's orders.
 * Idempotent: the same ID sent again (double click, retry) returns the transfer already saved and adds nothing.
 */
export async function POST(request: Request) {
  const denied = await dashboardDenied(request, ["money"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: Record<string, unknown>;
  try {
    const value = await request.json();
    body = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  if (typeof body.id !== "string" || !UUID.test(body.id)) return json(400, { success: false, error: { code: "INVALID_TRANSFER", message: "رقم التحويل غير صحيح. يرجى فتح النافذة من جديد." } });
  const transfer = sanitizeTransfer(body, body.id.toLowerCase(), new Date());
  if ("error" in transfer) return json(400, { success: false, error: { code: "INVALID_TRANSFER", message: transfer.error } });
  try {
    const vault = isOrderVaultConfigured();
    const [live, old] = await Promise.all([loadAllOrdersForSummary(storeOf(request)), vault ? loadOldOrders(storeOf(request)) : Promise.resolve({ orders: [], unreadable: 0 })]);
    const orders = new Map(mergeAllOrders(live.map(({ order }) => ({ order, details: null })), old.orders).map((order) => [order.orderId, order]));
    const foreign = transfer.allocations.find((row) => {
      const order = orders.get(row.orderId);
      return !order?.shipment || !sameCompany(order.shipment.company, transfer.company);
    });
    if (foreign) return json(400, { success: false, error: { code: "NOT_THIS_COMPANY", message: `الأوردر ${foreign.orderId} مش مع ${transfer.company}.` } });
    const saved = await saveCourierTransferOnce(storeOf(request), transfer);
    if (!saved) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "تعذر تأكيد الحفظ. يرجى المحاولة مرة أخرى." } });
    return json(200, { success: true, transfer: saved.transfer, duplicate: !saved.created });
  } catch (error) {
    console.error("[admin] courier transfer save failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
