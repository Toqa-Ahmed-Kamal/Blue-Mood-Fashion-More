import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { sanitizeProductOrder } from "@/lib/shop-product-order";
import { loadProductOrder, loadShop, saveProductOrder } from "@/lib/shop-store";

export const runtime = "nodejs";

/** Saves the order of the store's products on its pages: { ids } (all of them, or one section's). */
export async function PUT(request: Request) {
  const gate = await requireShopAccess(request, ["catalog"], { write: true, feature: "productTools" });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request, 40_000);
  if (body instanceof Response) return body;
  try {
    const [{ products }, current] = await Promise.all([loadShop(gate.storeId), loadProductOrder(gate.storeId)]);
    const checked = sanitizeProductOrder(body, products, current);
    if ("error" in checked) return shopFail(400, "INVALID_ORDER", checked.error);
    await saveProductOrder(gate.storeId, checked.ids);
    const { products: ordered } = await loadShop(gate.storeId);
    return shopJson(200, { success: true, products: ordered });
  } catch {
    return storageFailed("حفظ الترتيب");
  }
}
