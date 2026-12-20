import { requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { cairoDay, checkRange } from "@/lib/shop-money";
import { ordersBetween } from "@/lib/shop-orders-store";
import { loadShop } from "@/lib/shop-store";
import { visitsReport } from "@/lib/shop-visits";
import { loadShopVisits } from "@/lib/shop-visits-store";

export const runtime = "nodejs";

/** Visits, orders and sales per day of a period (?from=YYYY-MM-DD&to=YYYY-MM-DD), sources and most viewed products. */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["money", "marketing"], { feature: "stats" });
  if (gate instanceof Response) return gate;
  const params = new URL(request.url).searchParams;
  const range = checkRange(params.get("from"), params.get("to"));
  if ("error" in range) return shopFail(400, "INVALID_RANGE", range.error);
  try {
    const start = Date.parse(`${range.from}T00:00:00Z`) - 86_400_000;
    const end = Date.parse(`${range.to}T23:59:59Z`) + 86_400_000;
    const [stored, orders, shop] = await Promise.all([loadShopVisits(gate.storeId, range.from, range.to), ordersBetween(gate.storeId, start, end), loadShop(gate.storeId)]);
    // Sales = products after any offer discount, without delivery; cancelled orders are left out.
    const points = orders.map((order) => ({ day: cairoDay(order.createdAt), value: order.subtotal - (order.discount ?? 0), sold: order.status !== "cancelled" }));
    const report = visitsReport(stored, points);
    const names = new Map(shop.products.map((product) => [product.id, product.name]));
    return shopJson(200, { success: true, report: { ...report, products: report.products.map((item) => ({ ...item, name: names.get(item.productId) ?? "منتج محذوف" })) } });
  } catch {
    return storageFailed("تحميل الإحصائيات");
  }
}
