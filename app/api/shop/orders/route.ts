import { after } from "next/server";
import { isSameOrigin } from "@/lib/admin-auth";
import { storeGate } from "@/lib/admin-users";
import { clientIp, hashIp } from "@/lib/analytics-store";
import { sealRecord } from "@/lib/order-vault";
import { getStoreState } from "@/lib/platform/store-directory";
import { cairoMonthStart, ordersFull, storeLimits } from "@/lib/platform/plan-limits";
import { loadStoreFeatures } from "@/lib/platform/store-features";
import { readShopBody, shopFail, shopJson } from "@/lib/platform/shop-access";
import { newOrderAlertText } from "@/lib/shop-alerts";
import { loadTelegramAlert } from "@/lib/shop-alerts-store";
import { loadMarketing } from "@/lib/shop-marketing-store";
import { checkCheckout, type ShopOrder } from "@/lib/shop-orders";
import { allowOrder, countOrders, customerAad, nextOrderNumber, saveNewOrder } from "@/lib/shop-orders-store";
import { giveStock, loadShop, takeStock } from "@/lib/shop-store";
import { isBm, type StoreId } from "@/lib/store-keys";
import { sendTelegramMessage } from "@/lib/telegram";

export const runtime = "nodejs";

/**
 * Tells the store owner on her own Telegram (if she set it up in the settings). Never on a preview deployment, never
 * Blue Mood's bot, and a failure never touches the order (it is already saved).
 */
async function alertOwner(storeId: StoreId, order: ShopOrder) {
  if (process.env.VERCEL_ENV === "preview") return;
  try {
    const alert = await loadTelegramAlert(storeId);
    if (!alert) return;
    const name = (await getStoreState(storeId).catch(() => null))?.name ?? "المتجر";
    await sendTelegramMessage(alert.botToken, alert.chatId, newOrderAlertText(name, order));
  } catch (error) {
    console.error("[shop] new-order alert not sent", error instanceof Error ? error.message : "");
  }
}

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
    // A store's offers come off by themselves; if they can't be read the order goes through at full price.
    // Offers and the owner's alert only when the super admin left them on for this store.
    const features = await loadStoreFeatures(storeId);
    const [shop, marketing] = await Promise.all([loadShop(storeId), features.marketing ? loadMarketing(storeId).catch(() => null) : null]);
    const checked = checkCheckout(body, shop.products, shop.settings, marketing?.offers ?? []);
    if ("error" in checked) return shopFail(400, "INVALID_ORDER", checked.error);
    // The plan's orders a month (from the 1st, Cairo time). If it can't be read, the order goes through.
    const limits = await storeLimits(storeId);
    if (limits) {
      const thisMonth = await countOrders(storeId, cairoMonthStart()).catch(() => null);
      if (thisMonth && ordersFull(thisMonth.since, limits)) return shopFail(409, "STORE_FULL", "المتجر مش بيستقبل طلبات جديدة من الموقع الشهر ده. يرجى التواصل مع المتجر مباشرة.");
    }
    const number = await nextOrderNumber(storeId);
    const sealed = sealRecord(storeId, customerAad(number), checked.customer);
    if (!sealed) {
      console.error("[shop] order not saved: ORDER_DATA_KEY missing");
      return shopFail(503, "NOT_READY", "تعذر استلام الطلب الآن. يرجى المحاولة لاحقًا.");
    }
    // Counted stock is taken all at once (another order may have taken the last pieces since the check above).
    const pieces = checked.lines.map((line) => ({ productId: line.productId, quantity: line.quantity }));
    const short = await takeStock(storeId, pieces, { reason: "order", ref: String(number) });
    if (short) {
      const name = checked.lines.find((line) => line.productId === short)?.name ?? "";
      return shopFail(409, "OUT_OF_STOCK", `"${name}": الكمية المتاحة أقل من المطلوب. يرجى تعديل السلة.`);
    }
    const now = new Date().toISOString();
    const order: ShopOrder = { number, createdAt: now, updatedAt: now, status: "new", lines: checked.lines, subtotal: checked.subtotal, shippingFee: checked.shippingFee, total: checked.total, governorate: checked.customer.governorate, sealed, stockTaken: true };
    if (checked.discount > 0) {
      order.discount = checked.discount;
      order.offers = checked.offers;
    }
    if (!(await saveNewOrder(storeId, order))) {
      await giveStock(storeId, pieces, { reason: "order-failed", ref: String(number) }).catch(() => undefined);
      return shopFail(502, "NOT_PERSISTED", "تعذر حفظ الطلب. يرجى المحاولة مرة أخرى.");
    }
    if (features.alerts) after(() => alertOwner(storeId, order));
    return shopJson(200, { success: true, order: { number, subtotal: order.subtotal, discount: order.discount ?? 0, shippingFee: order.shippingFee, total: order.total } });
  } catch {
    return shopFail(502, "STORAGE_UNAVAILABLE", "تعذر استلام الطلب الآن. يرجى المحاولة مرة أخرى.");
  }
}
