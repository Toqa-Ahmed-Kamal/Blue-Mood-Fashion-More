import { requireShopAccess, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { PRODUCT_ID } from "@/lib/shop";
import { stockLogRows } from "@/lib/shop-stock-log";
import { loadShop, loadStockLog } from "@/lib/shop-store";

export const runtime = "nodejs";

/** The newest stock moves of the store (?productId= for one product), with product names. */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["catalog", "inventory"], { feature: "productTools" });
  if (gate instanceof Response) return gate;
  const asked = new URL(request.url).searchParams.get("productId") ?? "";
  const productId = PRODUCT_ID.test(asked) ? asked : "";
  try {
    const [{ products }, moves] = await Promise.all([loadShop(gate.storeId), loadStockLog(gate.storeId)]);
    const names = new Map(products.map((product) => [product.id, product.name]));
    return shopJson(200, { success: true, moves: stockLogRows(moves, names, productId).slice(0, 300) });
  } catch {
    return storageFailed("تحميل سجل المخزون");
  }
}
