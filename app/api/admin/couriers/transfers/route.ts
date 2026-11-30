import { isSameOrigin } from "@/lib/admin-auth";
import { accessDenied } from "@/lib/admin-users";
import { mergeAllOrders } from "@/lib/all-orders";
import { loadAllOrdersForSummary } from "@/lib/analytics-store";
import { saveCourierTransfer } from "@/lib/couriers-store";
import { loadOldOrders } from "@/lib/old-orders-store";
import { isOrderVaultConfigured } from "@/lib/order-vault";
import { RedisUnavailableError } from "@/lib/redis";
import { sameCompany, sanitizeTransfer } from "@/lib/shipment";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Records one payment from a shipping company, split over the orders it pays for.
 * Body: { company, amount, date: YYYY-MM-DD, note?, allocations: [{ orderId, amount }] } — the shares must add up to
 * the amount, and every order must be one of this company's orders.
 */
export async function POST(request: Request) {
  const denied = await accessDenied(request, ["orders"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const transfer = sanitizeTransfer(body, crypto.randomUUID(), new Date());
  if ("error" in transfer) return json(400, { success: false, error: { code: "INVALID_TRANSFER", message: transfer.error } });
  try {
    const vault = isOrderVaultConfigured();
    const [live, old] = await Promise.all([loadAllOrdersForSummary(), vault ? loadOldOrders() : Promise.resolve({ orders: [], unreadable: 0 })]);
    const orders = new Map(mergeAllOrders(live.map(({ order }) => ({ order, details: null })), old.orders).map((order) => [order.orderId, order]));
    const foreign = transfer.allocations.find((row) => {
      const order = orders.get(row.orderId);
      return !order?.shipment || !sameCompany(order.shipment.company, transfer.company);
    });
    if (foreign) return json(400, { success: false, error: { code: "NOT_THIS_COMPANY", message: `الأوردر ${foreign.orderId} مش مع ${transfer.company}.` } });
    const saved = await saveCourierTransfer(transfer);
    return saved ? json(200, { success: true, transfer: saved }) : json(502, { success: false, error: { code: "NOT_PERSISTED", message: "تعذر تأكيد الحفظ. يرجى المحاولة مرة أخرى." } });
  } catch (error) {
    console.error("[admin] courier transfer save failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "تعذر الوصول للبيانات الآن. يرجى المحاولة مرة أخرى." } });
  }
}
