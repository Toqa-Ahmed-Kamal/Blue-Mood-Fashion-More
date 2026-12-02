import { isSameOrigin } from "@/lib/admin-auth";
import { dashboardDenied } from "@/lib/admin-users";
import { sanitizeProductCost } from "@/lib/finance";
import { saveProductCost } from "@/lib/finance-store";
import { RedisUnavailableError } from "@/lib/redis";
import { CUSTOM_PRODUCTS_TAG, ensureCustomProducts } from "@/lib/custom-products-store";
import { revalidateTag } from "next/cache";
import { storeOf } from "@/lib/platform/store-header";

export const runtime = "nodejs";

const json = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Saves a catalog product's factory name and factory price per piece. Body: { factory, cost }. */
export async function PUT(request: Request, context: { params: Promise<{ productId: string }> }) {
  const denied = await dashboardDenied(request, ["products"]);
  if (denied) return denied;
  if (!isSameOrigin(request)) return json(403, { success: false, error: { code: "FORBIDDEN" } });
  const { productId } = await context.params;
  await ensureCustomProducts(storeOf(request));
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { success: false, error: { code: "INVALID_JSON" } });
  }
  const cost = sanitizeProductCost(productId, body);
  if (!cost) return json(400, { success: false, error: { code: "INVALID_COST", message: "راجعي المنتج وسعر المصنع (رقم موجب أو فاضي)." } });
  try {
    const saved = await saveProductCost(storeOf(request), cost);
    if (!saved) return json(502, { success: false, error: { code: "NOT_PERSISTED", message: "الحفظ ما اتأكدش. جربي تاني." } });
    // The offer's "one pajama at 220" rule follows the factory price.
    await ensureCustomProducts(storeOf(request), true);
    revalidateTag(CUSTOM_PRODUCTS_TAG, { expire: 0 });
    return json(200, { success: true, cost: saved });
  } catch (error) {
    console.error("[admin] product cost save failed", { reason: error instanceof RedisUnavailableError ? error.message : "UNEXPECTED" });
    return json(502, { success: false, error: { code: "STORAGE_UNAVAILABLE", message: "مقدرناش نحفظ دلوقتي. جربي تاني." } });
  }
}
