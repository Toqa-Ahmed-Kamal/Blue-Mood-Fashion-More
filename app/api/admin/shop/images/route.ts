import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { MAX_IMAGE_BASE64, newShopImageId, shopImagePath, shopImageType } from "@/lib/shop";
import { saveImage } from "@/lib/shop-store";

export const runtime = "nodejs";

/**
 * Uploads one photo (resized in the browser): { data: base64 JPEG / PNG / WebP }. Returns its ID, which the
 * product or the logo then names. A photo nothing uses is removed after a day.
 */
export async function POST(request: Request) {
  const gate = await requireShopAccess(request, ["catalog", "settings", "marketing"], { write: true });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request, MAX_IMAGE_BASE64 + 1000);
  if (body instanceof Response) return body;
  const type = shopImageType(body.data);
  if (!type) return shopFail(400, "INVALID_IMAGE", "الصورة غير مدعومة. الصيغ المسموحة: JPG أو PNG أو WebP.");
  const id = newShopImageId();
  try {
    const saved = await saveImage(gate.storeId, { id, type, data: body.data as string });
    if (!saved.ok) return shopFail(409, "IMAGES_FULL", "تم الوصول للحد الأقصى من الصور. يرجى حذف منتجات أو صور غير مستخدمة.");
    return shopJson(200, { success: true, imageId: id, url: shopImagePath(id) });
  } catch {
    return storageFailed("رفع الصورة");
  }
}
