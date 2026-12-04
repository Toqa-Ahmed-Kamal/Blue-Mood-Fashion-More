import { readShopBody, requireShopAccess, shopFail, shopJson, storageFailed } from "@/lib/platform/shop-access";
import { sanitizeShopSettings } from "@/lib/shop";
import { knownImages, saveSettings } from "@/lib/shop-store";

export const runtime = "nodejs";

/** Saves the store's settings (the whole form). The logo must be a photo this store uploaded. */
export async function PUT(request: Request) {
  const gate = await requireShopAccess(request, ["settings"], { write: true });
  if (gate instanceof Response) return gate;
  const body = await readShopBody(request);
  if (body instanceof Response) return body;
  const checked = sanitizeShopSettings(body);
  if ("error" in checked) return shopFail(400, "INVALID_SETTINGS", checked.error);
  try {
    const logo = checked.settings.logoImageId;
    if (logo && !(await knownImages(gate.storeId, [logo])).has(logo)) return shopFail(400, "UNKNOWN_IMAGE", "صورة الشعار غير موجودة. يرجى رفعها مرة أخرى.");
    const saved = await saveSettings(gate.storeId, checked.settings);
    if (!saved) return storageFailed("حفظ الإعدادات");
    return shopJson(200, { success: true, settings: saved });
  } catch {
    return storageFailed("حفظ الإعدادات");
  }
}
