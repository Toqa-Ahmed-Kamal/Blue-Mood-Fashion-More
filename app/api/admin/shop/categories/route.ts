import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { sanitizeCategories } from "@/lib/shop";
import { saveCategories } from "@/lib/shop-store";

export const runtime = "nodejs";

/**
 * Saves the whole list of sections, in order: { categories: [{ id?, name }] }. A section left out is removed;
 * its products stay, shown as "no section".
 */
export async function PUT(request: Request) {
  const gate = await requireShopAccess(request, ["catalog"], { write: true });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  const checked = sanitizeCategories(body.categories);
  if ("error" in checked) return shopFail(400, "INVALID_CATEGORIES", checked.error);
  try {
    const saved = await saveCategories(gate.storeId, checked.categories);
    if (!saved) return storageFailed("حفظ الأقسام");
    return shopJson(200, { success: true, categories: saved });
  } catch {
    return storageFailed("حفظ الأقسام");
  }
}
