import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { isOrderStatus } from "@/lib/shop-orders";
import { setOrderStatus } from "@/lib/shop-orders-store";

export const runtime = "nodejs";

type Context = { params: Promise<{ orderNumber: string }> };

/** Changes an order's status: { status: new | confirmed | shipped | delivered | cancelled }. */
export async function PATCH(request: Request, context: Context) {
  const gate = await requireShopAccess(request, ["orders"], { write: true });
  if (gate instanceof Response) return gate;
  const { orderNumber } = await context.params;
  const number = /^\d{4,9}$/.test(orderNumber) ? Number(orderNumber) : NaN;
  if (!Number.isInteger(number)) return shopFail(404, "NOT_FOUND", "الطلب غير موجود.");
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  if (!isOrderStatus(body.status)) return shopFail(400, "INVALID_STATUS", "حالة الطلب غير صحيحة.");
  try {
    const order = await setOrderStatus(gate.storeId, number, body.status);
    if (!order) return shopFail(404, "NOT_FOUND", "الطلب غير موجود.");
    return shopJson(200, { success: true, status: order.status, updatedAt: order.updatedAt });
  } catch {
    return storageFailed("تحديث الطلب");
  }
}
