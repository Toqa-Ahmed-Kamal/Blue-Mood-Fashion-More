import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { PRODUCT_ID, sanitizeShopProduct } from "@/lib/shop";
import { deleteProduct, knownImages, loadProduct, loadShop, saveProduct } from "@/lib/shop-store";

export const runtime = "nodejs";

type Context = { params: Promise<{ productId: string }> };
const notFound = () => shopFail(404, "NOT_FOUND", "المنتج غير موجود.");

/** Saves the whole product form. Photos it already had stay valid; new ones must be uploaded to this store. */
export async function PUT(request: Request, context: Context) {
  const gate = await requireShopAccess(request, ["catalog"], { write: true });
  if (gate instanceof Response) return gate;
  const { productId } = await context.params;
  if (!PRODUCT_ID.test(productId)) return notFound();
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  try {
    const [current, { categories }] = await Promise.all([loadProduct(gate.storeId, productId), loadShop(gate.storeId)]);
    if (!current) return notFound();
    const checked = sanitizeShopProduct(body, categories);
    if ("error" in checked) return shopFail(400, "INVALID_PRODUCT", checked.error);
    const added = checked.input.images.filter((id) => !current.images.includes(id));
    const known = await knownImages(gate.storeId, added);
    if (added.some((id) => !known.has(id))) return shopFail(400, "UNKNOWN_IMAGE", "إحدى الصور غير موجودة. يرجى رفعها مرة أخرى.");
    // The count is written only when it was changed in the form (orders may have taken pieces since it opened).
    const saved = await saveProduct(gate.storeId, { ...current, ...checked.input, updatedAt: new Date().toISOString() }, { setStock: body.stockChanged === true, before: current.stock, by: gate.access.name });
    if (!saved) return storageFailed("حفظ المنتج");
    return shopJson(200, { success: true, product: saved });
  } catch {
    return storageFailed("حفظ المنتج");
  }
}

export async function DELETE(request: Request, context: Context) {
  const gate = await requireShopAccess(request, ["catalog"], { write: true });
  if (gate instanceof Response) return gate;
  const { productId } = await context.params;
  if (!PRODUCT_ID.test(productId)) return notFound();
  try {
    if (!(await deleteProduct(gate.storeId, productId))) return notFound();
    return shopJson(200, { success: true });
  } catch {
    return storageFailed("حذف المنتج");
  }
}
