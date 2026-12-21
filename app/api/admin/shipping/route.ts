import { revalidateTag } from "next/cache";

import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { CUSTOM_PRODUCTS_TAG, ensureCustomProducts, loadShippingFees, saveShippingFees } from "@/lib/custom-products-store";
import { RedisUnavailableError } from "@/lib/redis";
import { originalShippingFee } from "@/lib/shipping-rates";
import { sanitizeShippingFees } from "@/lib/shipping-fees";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failed = (scope: string, error: unknown) => {
  console.error(`[admin] shipping prices ${scope} failed`, { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
  return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نوصل للبيانات دلوقتي. جربي تاني." } });
};

/** The prices changed from the admin: { fees: { governorate: number | null } } (the rest keep the original price). */
export async function GET(request: Request) {
  const denied = await dashboardDenied(request, ["products"]);
  if (denied) return denied;
  try {
    return json(200, { success: true, fees: await loadShippingFees(storeOf(request)) });
  } catch (error) {
    return failed("read", error);
  }
}

/** Saves the changed prices only. Body: { fees: { governorate: number | null } } (null = confirmed with the customer). */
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
  const input = sanitizeShippingFees(body);
  if ("error" in input) return json(400, { success: false, error: { code: "INVALID_VALUE", message: input.error } });
  try {
    const storeId = storeOf(request);
    const fees = await saveShippingFees(storeId, input.fees);
    const kept = Object.entries(input.fees).every(([name, fee]) => (fees[name] === undefined ? originalShippingFee(name) : fees[name]) === fee);
    if (!kept) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
    await ensureCustomProducts(storeId, true);
    revalidateTag(CUSTOM_PRODUCTS_TAG, { expire: 0 });
    return json(200, { success: true, fees });
  } catch (error) {
    return failed("save", error);
  }
}
