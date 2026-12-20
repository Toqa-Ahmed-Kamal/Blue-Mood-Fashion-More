import { revalidateTag } from "next/cache";

import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { CUSTOM_PRODUCTS_TAG, ensureCustomProducts, loadProductOrder, saveProductOrder } from "@/lib/custom-products-store";
import { sanitizeOrderInput } from "@/lib/product-order";
import { RedisUnavailableError } from "@/lib/redis";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failed = (scope: string, error: unknown) => {
  console.error(`[admin] product order ${scope} failed`, { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
  return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
};

/** The saved order of every store section: { order: { category: [productId…] } }. */
export async function GET(request: Request) {
  const denied = await dashboardDenied(request, ["products"]);
  if (denied) return denied;
  try {
    return json(200, { success: true, order: await loadProductOrder(storeOf(request)) });
  } catch (error) {
    return failed("read", error);
  }
}

/** Saves one section's order. Body: { category, ids: [productId…] } (an empty list = back to the original order). */
export async function PUT(request: Request) {
  const denied = await dashboardDenied(request, ["products"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  try {
    const storeId = storeOf(request);
    // The added products must be in the catalog before the IDs are checked.
    await ensureCustomProducts(storeId);
    const input = sanitizeOrderInput(body);
    if ("error" in input) return json(400, { success: false, error: { code: "INVALID_VALUE", message: input.error } });
    const saved = await saveProductOrder(storeId, input.category, input.ids);
    if (!saved) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
    await ensureCustomProducts(storeId, true);
    revalidateTag(CUSTOM_PRODUCTS_TAG, { expire: 0 });
    return json(200, { success: true, category: input.category, ids: input.ids });
  } catch (error) {
    return failed("save", error);
  }
}
