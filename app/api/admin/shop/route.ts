import { requireShopAccess, shopCan, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { SHOP_GOVERNORATES } from "@/lib/shop";
import { loadShop } from "@/lib/shop-store";

export const runtime = "nodejs";

/** The store's catalog and settings for its dashboard (any member who may open products or settings). */
export async function GET(request: Request) {
  const gate = await requireShopAccess(request, ["catalog", "settings"]);
  if (gate instanceof Response) return gate;
  try {
    const shop = await loadShop(gate.storeId);
    return shopJson(200, {
      success: true,
      ...shop,
      governorates: SHOP_GOVERNORATES,
      can: { catalog: shopCan(gate.access, "catalog"), settings: shopCan(gate.access, "settings") },
    });
  } catch {
    return storageFailed("تحميل بيانات المتجر");
  }
}
