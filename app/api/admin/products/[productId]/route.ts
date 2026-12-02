import { revalidateTag } from "next/cache";

import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { CUSTOM_PRODUCT_ID_PATTERN, imagePath, imageTypeOf, newImageId, sanitizeProductEdit, sanitizeProductInput, toCatalogProduct } from "@/lib/custom-products";
import { CUSTOM_PRODUCTS_TAG, ensureCustomProducts, loadCustomProduct, saveCustomProduct, saveProductEdit } from "@/lib/custom-products-store";
import { RedisUnavailableError } from "@/lib/redis";
import { findProduct, originalProduct } from "@/lib/site-data";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const MAX_BODY_LENGTH = 1_000_000;

/**
 * Edits a product. Admin-added: all fields, and optionally a new `image` (base64). Built-in (in the code):
 * name, description, size and hidden, saved as an edit over the code's version (`restore: true` removes it;
 * the price has its own route). The product ID never changes, so past orders stay linked.
 */
export async function PATCH(request: Request, context: { params: Promise<{ productId: string }> }) {
  const denied = await dashboardDenied(request, ["products"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const { productId } = await context.params;
  const original = originalProduct(productId);
  if (!original && !CUSTOM_PRODUCT_ID_PATTERN.test(productId)) return json(404, { success: false, error: { code: "NOT_FOUND", message: "المنتج مش موجود." } });
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_LENGTH) return json(413, { success: false, error: { code: "TOO_LARGE", message: "الصورة كبيرة. جربي صورة تانية." } });
    body = JSON.parse(text);
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  if (original) {
    const checkedEdit = body.restore === true ? { edit: {} } : sanitizeProductEdit(body, original);
    if ("error" in checkedEdit) return json(400, { success: false, error: { code: "INVALID_PRODUCT", message: checkedEdit.error } });
    try {
      if (!(await saveProductEdit(storeOf(request), productId, checkedEdit.edit))) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
      await ensureCustomProducts(storeOf(request), true);
      revalidateTag(CUSTOM_PRODUCTS_TAG, { expire: 0 });
      return json(200, { success: true, product: findProduct(productId) });
    } catch (error) {
      console.error("[admin] product edit failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
      return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
    }
  }
  const checked = sanitizeProductInput(body);
  if ("error" in checked) return json(400, { success: false, error: { code: "INVALID_PRODUCT", message: checked.error } });

  try {
    const current = await loadCustomProduct(storeOf(request), productId);
    if (!current) return json(404, { success: false, error: { code: "NOT_FOUND", message: "المنتج مش موجود." } });
    if (checked.input.category !== current.category) return json(400, { success: false, error: { code: "CATEGORY_FIXED", message: "القسم مش بيتغير بعد الإضافة (الكود مربوط بيه)." } });
    let image: { id: string; type: string; data: string } | undefined;
    if (typeof body.image === "string" && body.image) {
      const type = imageTypeOf(body.image);
      if (!type) return json(400, { success: false, error: { code: "INVALID_IMAGE", message: "الصورة لازم تبقى JPG أو PNG أو WebP." } });
      image = { id: newImageId(), type, data: body.image };
    }
    // Team marks stay (a product waiting for approval is approved from "الفريق والعروض").
    const product = toCatalogProduct(productId, checked.input, image ? imagePath(image.id) : current.image, { addedBy: current.addedBy, pending: current.pending, approved: current.approved, removed: current.removed });
    const saved = await saveCustomProduct(storeOf(request), product, image);
    if (!saved) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
    await ensureCustomProducts(storeOf(request), true);
    revalidateTag(CUSTOM_PRODUCTS_TAG, { expire: 0 });
    return json(200, { success: true, product: saved });
  } catch (error) {
    console.error("[admin] product update failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
  }
}
