import { productsFull, storeLimits } from "@/lib/platform/plan-limits";
import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { MAX_PRODUCTS, newShopProductId, sanitizeShopProduct, type ShopProduct } from "@/lib/shop";
import { countProducts, knownImages, loadShop, saveProduct } from "@/lib/shop-store";

export const runtime = "nodejs";

/** Adds a product. Photos are uploaded first (/api/admin/shop/images) and named here by ID. */
export async function POST(request: Request) {
  const gate = await requireShopAccess(request, ["catalog"], { write: true });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  try {
    const { categories } = await loadShop(gate.storeId);
    const checked = sanitizeShopProduct(body, categories);
    if ("error" in checked) return shopFail(400, "INVALID_PRODUCT", checked.error);
    const [count, limits] = await Promise.all([countProducts(gate.storeId), storeLimits(gate.storeId)]);
    if (count >= MAX_PRODUCTS) return shopFail(409, "PRODUCTS_FULL", `الحد الأقصى ${MAX_PRODUCTS} منتج.`);
    if (limits && productsFull(count, limits)) return shopFail(409, "PLAN_PRODUCTS_FULL", `باقة المتجر بتسمح بـ ${limits.products} منتج بس. كلمي إدارة المنصة لو محتاجة أكتر.`);
    const known = await knownImages(gate.storeId, checked.input.images);
    if (checked.input.images.some((id) => !known.has(id))) return shopFail(400, "UNKNOWN_IMAGE", "إحدى الصور غير موجودة. يرجى رفعها مرة أخرى.");
    const now = new Date().toISOString();
    const product: ShopProduct = { id: newShopProductId(), ...checked.input, createdAt: now, updatedAt: now };
    const saved = await saveProduct(gate.storeId, product, { setStock: true, by: gate.access.name });
    if (!saved) return storageFailed("حفظ المنتج");
    return shopJson(200, { success: true, product: saved });
  } catch {
    return storageFailed("حفظ المنتج");
  }
}
