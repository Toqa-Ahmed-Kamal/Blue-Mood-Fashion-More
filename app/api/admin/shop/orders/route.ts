import { requireShopAccess, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { listOrders } from "@/lib/shop-orders-store";

export const runtime = "nodejs";

/** The store's orders, newest first, with the customer's details (members who may open orders). */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["orders"]);
  if (gate instanceof Response) return gate;
  try {
    return shopJson(200, { success: true, orders: await listOrders(gate.storeId) });
  } catch {
    return storageFailed("تحميل الطلبات");
  }
}
