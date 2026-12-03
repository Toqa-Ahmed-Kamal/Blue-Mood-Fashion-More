import { revalidateTag } from "next/cache";

import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { CUSTOM_PRODUCT_ID_PATTERN, inputOf, toCatalogProduct } from "@/lib/custom-products";
import { CUSTOM_PRODUCTS_TAG, ensureCustomProducts, loadCustomProduct, loadProductEdits, saveCustomProduct, saveProductEdit } from "@/lib/custom-products-store";
import { RedisUnavailableError } from "@/lib/redis";
import { originalProduct } from "@/lib/site-data";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Deletes a product from the dashboard (body { deleted: true }) or brings it back ({ deleted: false }).
 * Any product: built-in (an edit over the code's version) or added (marked removed). It leaves the store and the
 * products table, but its ID, name and prices stay, so past orders, stock and finance keep working.
 */
export async function PUT(request: Request, context: { params: Promise<{ productId: string }> }) {
  const denied = await dashboardDenied(request, ["products"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const { productId } = await context.params;
  const original = originalProduct(productId);
  if (!original && !CUSTOM_PRODUCT_ID_PATTERN.test(productId)) return json(404, { success: false, error: { code: "NOT_FOUND", message: "المنتج مش موجود." } });
  let deleted: boolean;
  try {
    const body = (await request.json()) as { deleted?: unknown };
    if (typeof body?.deleted !== "boolean") throw new Error("INVALID");
    deleted = body.deleted;
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const store = storeOf(request);
  try {
    let saved: boolean;
    if (original) {
      const edit = { ...(await loadProductEdits(store))[productId] };
      delete edit.deleted;
      saved = await saveProductEdit(store, productId, deleted ? { ...edit, deleted: true } : edit);
    } else {
      const current = await loadCustomProduct(store, productId);
      if (!current) return json(404, { success: false, error: { code: "NOT_FOUND", message: "المنتج مش موجود." } });
      const product = toCatalogProduct(productId, inputOf(current), current.image, { addedBy: current.addedBy, pending: current.pending, approved: current.approved, removed: deleted || undefined });
      saved = (await saveCustomProduct(store, product)) !== null;
    }
    if (!saved) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
    await ensureCustomProducts(store, true);
    revalidateTag(CUSTOM_PRODUCTS_TAG, { expire: 0 });
    return json(200, { success: true });
  } catch (error) {
    console.error("[admin] product delete failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
  }
}
