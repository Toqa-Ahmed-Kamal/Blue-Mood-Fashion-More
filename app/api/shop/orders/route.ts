import { isSameOrigin } from "@/lib/admin-auth";
import { storeGate } from "@/lib/admin-users";
import { clientIp, hashIp } from "@/lib/analytics-store";
import { sealRecord } from "@/lib/order-vault";
import { readShopBody, shopFail, shopJson } from "@/lib/platform/shop-access";
import { checkCheckout, type ShopOrder } from "@/lib/shop-orders";
import { allowOrder, customerAad, nextOrderNumber, saveNewOrder } from "@/lib/shop-orders-store";
import { giveStock, loadShop, takeStock } from "@/lib/shop-store";
import { isBm } from "@/lib/store-keys";

export const runtime = "nodejs";

/**
 * A customer's order on a store other than Blue Mood (Blue Mood has its own /api/orders).
 * Body: { lines: [{ productId, size, color, quantity }], customer: { name, phone, governorate, area, address, notes } }.
 * Prices and delivery come from the store's catalog and settings; the customer's details are sealed.
 */
export async function POST(request: Request) {
  const gate = await storeGate(request);
  if (gate instanceof Response) return gate;
  const { storeId } = gate;
  if (isBm(storeId)) return shopFail(404, "NOT_AVAILABLE_FOR_STORE");
  if (!isSameOrigin(request)) return shopFail(403, "FORBIDDEN");
  const body = await readShopBody(request, 30_000);
  if (body instanceof Response) return body;
  try {
    if (!(await allowOrder(storeId, hashIp(clientIp(request))))) return shopFail(429, "TOO_MANY", "تم إرسال طلبات كثيرة. يرجى المحاولة بعد قليل.");
    const shop = await loadShop(storeId);
    const checked = checkCheckout(body, shop.products, shop.settings);
    if ("error" in checked) return shopFail(400, "INVALID_ORDER", checked.error);
    const number = await nextOrderNumber(storeId);
    const sealed = sealRecord(storeId, customerAad(number), checked.customer);
    if (!sealed) {
      console.error("[shop] order not saved: ORDER_DATA_KEY missing");
      return shopFail(503, "NOT_READY", "تعذر استلام الطلب الآن. يرجى المحاولة لاحقًا.");
    }
    // Counted stock is taken all at once (another order may have taken the last pieces since the check above).
    const pieces = checked.lines.map((line) => ({ productId: line.productId, quantity: line.quantity }));
    const short = await takeStock(storeId, pieces);
    if (short) {
      const name = checked.lines.find((line) => line.productId === short)?.name ?? "";
      return shopFail(409, "OUT_OF_STOCK", `"${name}": الكمية المتاحة أقل من المطلوب. يرجى تعديل السلة.`);
    }
    const now = new Date().toISOString();
    const order: ShopOrder = { number, createdAt: now, updatedAt: now, status: "new", lines: checked.lines, subtotal: checked.subtotal, shippingFee: checked.shippingFee, total: checked.total, governorate: checked.customer.governorate, sealed, stockTaken: true };
    if (!(await saveNewOrder(storeId, order))) {
      await giveStock(storeId, pieces).catch(() => undefined);
      return shopFail(502, "NOT_PERSISTED", "تعذر حفظ الطلب. يرجى المحاولة مرة أخرى.");
    }
    return shopJson(200, { success: true, order: { number, subtotal: order.subtotal, shippingFee: order.shippingFee, total: order.total } });
  } catch {
    return shopFail(502, "STORAGE_UNAVAILABLE", "تعذر استلام الطلب الآن. يرجى المحاولة مرة أخرى.");
  }
}
